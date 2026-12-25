"use strict";

const { HttpError } = require("../lib/http-error");
const { withTransaction } = require("../lib/transaction");
const { PART1_MAX_TOTAL, PART1_TASKS, PART2_MAX, PART2_MAX_TOTAL, PART2_TASKS, maxPart1, scorePart1 } = require("./scoring");
const { keyProblem } = require("./variant-schema");

// The last changes may arrive a little after the deadline: slow phones, bad network.
const GRACE = "INTERVAL '30 seconds'";
const MAX_TOTAL = PART1_MAX_TOTAL + PART2_MAX_TOTAL;

const attemptColumns = `a.id, a.user_id, a.variant_id, a.attempt_number, a.status, a.started_at, a.deadline_at,
  a.finished_at, a.finish_reason, a.answers, a.part1_points, a.part1_score, a.part2_scores, a.part2_comments,
  a.part2_score, a.teacher_comment, a.reviewed_at, a.student_seen_at, a.retake_allowed`;

const number = (value) => (value === null || value === undefined ? null : Number(value));
const isAdmin = (user) => user.role === "admin";

function scored(answerKey, answers) {
  const { points, total } = scorePart1(answerKey, answers || {});
  return [JSON.stringify(points), total];
}

// Nobody has to press "finish": an expired attempt is closed on the next look at it.
async function closeExpired(db, userId = null) {
  const { rows } = await db.query(
    `SELECT a.id, a.answers, v.answer_key
       FROM exam_attempts AS a
       JOIN exam_variants AS v ON v.id = a.variant_id
      WHERE a.status = 'active' AND a.deadline_at + ${GRACE} < NOW()
        AND ($1::BIGINT IS NULL OR a.user_id = $1)`,
    [userId],
  );
  for (const row of rows) {
    await db.query(
      `UPDATE exam_attempts
          SET status = 'submitted', finished_at = deadline_at, finish_reason = 'time',
              part1_points = $2::JSONB, part1_score = $3, updated_at = NOW()
        WHERE id = $1 AND status = 'active'`,
      [row.id, ...scored(row.answer_key, row.answers)],
    );
  }
}

function attemptSummary(row) {
  const accepted = row.status === "accepted";
  return {
    id: String(row.id),
    number: Number(row.attempt_number),
    status: row.status,
    startedAt: row.started_at,
    deadlineAt: row.deadline_at,
    finishedAt: row.finished_at,
    finishReason: row.finish_reason,
    part1Score: number(row.part1_score),
    part1Max: PART1_MAX_TOTAL,
    // Points of an unfinished review are not shown.
    part2Score: accepted ? number(row.part2_score) : null,
    part2Max: PART2_MAX_TOTAL,
    totalScore: accepted ? Number(row.part1_score) + Number(row.part2_score) : null,
    totalMax: MAX_TOTAL,
    isNewReview: accepted && !row.student_seen_at,
  };
}

const canRetake = (user, row) => row.status !== "active" && (row.retake_allowed || isAdmin(user));

function variantSummary(row) {
  return {
    id: row.id,
    title: row.title,
    durationMinutes: Number(row.duration_minutes),
    taskCount: PART1_TASKS.length + PART2_TASKS.length,
    maxScore: MAX_TOTAL,
    isPublished: row.is_published,
  };
}

async function listForStudent(pool, user) {
  await closeExpired(pool, user.id);
  const [variants, attempts] = await Promise.all([
    pool.query(
      `SELECT id, title, duration_minutes, is_published, NOW() AS server_now
         FROM exam_variants ORDER BY sort_order, id`,
    ),
    pool.query(
      `SELECT ${attemptColumns} FROM exam_attempts AS a
        WHERE a.user_id = $1 ORDER BY a.variant_id, a.attempt_number DESC`,
      [user.id],
    ),
  ]);
  const latest = new Map();
  for (const row of attempts.rows) if (!latest.has(row.variant_id)) latest.set(row.variant_id, row);
  return {
    serverNow: variants.rows[0]?.server_now || new Date(),
    variants: variants.rows
      .filter((row) => row.is_published || isAdmin(user) || latest.has(row.id))
      .map((row) => {
        const attempt = latest.get(row.id);
        return {
          ...variantSummary(row),
          attempt: attempt ? attemptSummary(attempt) : null,
          canStart: (row.is_published || isAdmin(user)) && (!attempt || canRetake(user, attempt)),
        };
      }),
  };
}

function resultFor(attempt, variant) {
  const accepted = attempt.status === "accepted";
  return {
    part1: PART1_TASKS.map((task) => ({
      n: task,
      answer: attempt.answers[task] || "",
      right: variant.answer_key[task],
      points: Number(attempt.part1_points[task] || 0),
      max: maxPart1(task),
    })),
    part2: PART2_TASKS.map((task) => ({
      n: task,
      answer: attempt.answers[task] || "",
      points: accepted ? Number(attempt.part2_scores[task] || 0) : null,
      max: PART2_MAX[task],
      comment: accepted ? attempt.part2_comments[task] || "" : "",
    })),
    teacherComment: accepted ? attempt.teacher_comment : "",
    reviewedAt: accepted ? attempt.reviewed_at : null,
  };
}

// What the exam page shows. The tasks appear only after the start, the keys only after the finish.
async function getForStudent(pool, user, variantId, attemptId = null) {
  await closeExpired(pool, user.id);
  const [variants, attempts] = await Promise.all([
    pool.query(
      `SELECT id, title, duration_minutes, content, answer_key, is_published, NOW() AS server_now
         FROM exam_variants WHERE id = $1`,
      [variantId],
    ),
    pool.query(
      `SELECT ${attemptColumns} FROM exam_attempts AS a
        WHERE a.user_id = $1 AND a.variant_id = $2 ORDER BY a.attempt_number DESC`,
      [user.id, variantId],
    ),
  ]);
  const variant = variants.rows[0];
  if (!variant || (!variant.is_published && !isAdmin(user) && !attempts.rows.length)) {
    throw new HttpError(404, "exam_not_found", "Пробник не найден");
  }
  const latest = attempts.rows[0];
  const attempt = attemptId ? attempts.rows.find((row) => String(row.id) === attemptId) : latest;
  if (attemptId && !attempt) throw new HttpError(404, "attempt_not_found", "Попытка не найдена");
  const state = {
    serverNow: variant.server_now,
    variant: variantSummary(variant),
    attempt: attempt ? attemptSummary(attempt) : null,
    attempts: attempts.rows.map((row) => ({ id: String(row.id), number: Number(row.attempt_number), status: row.status })),
    canStart: (variant.is_published || isAdmin(user)) && (!latest || canRetake(user, latest)),
  };
  if (!attempt) return state;
  state.content = variant.content;
  if (attempt.status === "active") {
    state.answers = attempt.answers;
    return state;
  }
  state.result = resultFor(attempt, variant);
  if (attempt.status === "accepted" && !attempt.student_seen_at) {
    await pool.query("UPDATE exam_attempts SET student_seen_at = NOW() WHERE id = $1 AND student_seen_at IS NULL", [attempt.id]);
  }
  return state;
}

async function start(pool, user, variantId) {
  await closeExpired(pool, user.id);
  try {
    await withTransaction(pool, async (client) => {
      const variant = (await client.query(
        "SELECT id, duration_minutes, is_published FROM exam_variants WHERE id = $1", [variantId],
      )).rows[0];
      if (!variant || (!variant.is_published && !isAdmin(user))) {
        throw new HttpError(404, "exam_not_found", "Пробник не найден");
      }
      const { rows } = await client.query(
        `SELECT a.variant_id, a.status, a.attempt_number, a.retake_allowed, v.title
           FROM exam_attempts AS a JOIN exam_variants AS v ON v.id = a.variant_id
          WHERE a.user_id = $1 AND (a.variant_id = $2 OR a.status = 'active')
          ORDER BY a.attempt_number DESC`,
        [user.id, variantId],
      );
      const active = rows.find((row) => row.status === "active");
      if (active?.variant_id === variantId) return;
      if (active) throw new HttpError(409, "another_exam_active", `Сначала закончите «${active.title}»: его время уже идёт`);
      const latest = rows[0];
      if (latest && !canRetake(user, latest)) {
        throw new HttpError(409, "exam_already_done", "Этот пробник уже написан. Новую попытку может открыть преподаватель");
      }
      await client.query(
        `INSERT INTO exam_attempts (user_id, variant_id, attempt_number, deadline_at)
         VALUES ($1, $2, $3, NOW() + $4 * INTERVAL '1 minute')`,
        [user.id, variantId, latest ? Number(latest.attempt_number) + 1 : 1, Number(variant.duration_minutes)],
      );
    });
  } catch (error) {
    // Two clicks or two tabs at once: the exam has already started.
    if (error.code !== "23505") throw error;
  }
  return getForStudent(pool, user, variantId);
}

async function saveAnswers(pool, user, attemptId, answers) {
  const { rows } = await pool.query(
    `UPDATE exam_attempts SET answers = answers || $3::JSONB, updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status = 'active' AND NOW() <= deadline_at + ${GRACE}
      RETURNING deadline_at, NOW() AS server_now`,
    [attemptId, user.id, JSON.stringify(answers)],
  );
  if (!rows[0]) throw new HttpError(409, "exam_finished", "Экзамен уже завершён");
  return { deadlineAt: rows[0].deadline_at, serverNow: rows[0].server_now };
}

async function finish(pool, user, attemptId, answers) {
  const variantId = await withTransaction(pool, async (client) => {
    const attempt = (await client.query(
      `SELECT a.id, a.variant_id, a.status, a.answers, v.answer_key,
              NOW() <= a.deadline_at + ${GRACE} AS in_time
         FROM exam_attempts AS a JOIN exam_variants AS v ON v.id = a.variant_id
        WHERE a.id = $1 AND a.user_id = $2
          FOR UPDATE OF a`,
      [attemptId, user.id],
    )).rows[0];
    if (!attempt) throw new HttpError(404, "attempt_not_found", "Попытка не найдена");
    if (attempt.status !== "active") return attempt.variant_id;
    const all = attempt.in_time ? { ...attempt.answers, ...answers } : attempt.answers;
    await client.query(
      `UPDATE exam_attempts
          SET status = 'submitted', finished_at = LEAST(NOW(), deadline_at),
              finish_reason = CASE WHEN NOW() >= deadline_at THEN 'time' ELSE 'student' END,
              answers = $2::JSONB, part1_points = $3::JSONB, part1_score = $4, updated_at = NOW()
        WHERE id = $1`,
      [attempt.id, JSON.stringify(all), ...scored(attempt.answer_key, all)],
    );
    return attempt.variant_id;
  });
  return getForStudent(pool, user, variantId, attemptId);
}

// ---- Teacher ----

function waitingItem(row) {
  return {
    attemptId: String(row.id),
    attemptNumber: Number(row.attempt_number),
    studentId: String(row.user_id),
    studentName: row.display_name,
    title: row.title,
    status: row.status,
    finishedAt: row.finished_at,
    startedAt: row.started_at,
    deadlineAt: row.deadline_at,
    part1Score: number(row.part1_score),
    part1Max: PART1_MAX_TOTAL,
    part2Score: number(row.part2_score),
    part2Max: PART2_MAX_TOTAL,
    maxScore: MAX_TOTAL,
    retakeAllowed: row.retake_allowed,
  };
}

async function listAttempts(pool, { studentId = null } = {}) {
  await closeExpired(pool, studentId);
  const { rows } = await pool.query(
    `SELECT ${attemptColumns}, u.display_name, v.title
       FROM exam_attempts AS a
       JOIN users AS u ON u.id = a.user_id
       JOIN exam_variants AS v ON v.id = a.variant_id
      WHERE u.role = 'student' AND ($1::BIGINT IS NULL OR a.user_id = $1)
        AND ($1::BIGINT IS NOT NULL OR a.status <> 'accepted')
      ORDER BY a.finished_at NULLS LAST, a.id`,
    [studentId],
  );
  return rows.map(waitingItem);
}

async function overview(pool) {
  const attempts = await listAttempts(pool);
  const { rows } = await pool.query(
    `SELECT v.id, v.title, v.source_label, v.is_published,
            COUNT(a.id) FILTER (WHERE a.status <> 'active') AS finished_count
       FROM exam_variants AS v
       LEFT JOIN exam_attempts AS a ON a.variant_id = v.id
        AND a.user_id IN (SELECT id FROM users WHERE role = 'student')
      GROUP BY v.id ORDER BY v.sort_order, v.id`,
  );
  return {
    waiting: attempts.filter((item) => item.status === "submitted"),
    active: attempts.filter((item) => item.status === "active"),
    variants: rows.map((row) => ({
      id: row.id,
      title: row.title,
      sourceLabel: row.source_label,
      isPublished: row.is_published,
      finishedCount: Number(row.finished_count),
    })),
  };
}

async function getVariant(pool, variantId) {
  const row = (await pool.query(
    "SELECT id, title, source_label, is_published, content, answer_key FROM exam_variants WHERE id = $1", [variantId],
  )).rows[0];
  if (!row) throw new HttpError(404, "exam_not_found", "Пробник не найден");
  return {
    id: row.id, title: row.title, sourceLabel: row.source_label, isPublished: row.is_published,
    content: row.content, answerKey: row.answer_key,
  };
}

async function updateVariant(pool, variantId, { isPublished, answerKey }, audit) {
  await withTransaction(pool, async (client) => {
    const row = (await client.query(
      "SELECT id, content, answer_key, is_published FROM exam_variants WHERE id = $1 FOR UPDATE", [variantId],
    )).rows[0];
    if (!row) throw new HttpError(404, "exam_not_found", "Пробник не найден");
    const key = { ...row.answer_key, ...answerKey };
    for (const task of Object.keys(answerKey || {})) {
      const problem = keyProblem(row.content.tasks[Number(task) - 1], key[task]);
      if (problem) throw new HttpError(400, "invalid_answer_key", `Задание ${task}: ${problem}`);
    }
    await client.query(
      `UPDATE exam_variants SET is_published = $2, answer_key = $3::JSONB, updated_at = NOW() WHERE id = $1`,
      [variantId, isPublished ?? row.is_published, JSON.stringify(key)],
    );
    let rescored = 0;
    if (answerKey) {
      const { rows } = await client.query(
        "SELECT id, answers FROM exam_attempts WHERE variant_id = $1 AND status <> 'active' FOR UPDATE", [variantId],
      );
      for (const attempt of rows) {
        await client.query(
          "UPDATE exam_attempts SET part1_points = $2::JSONB, part1_score = $3, updated_at = NOW() WHERE id = $1",
          [attempt.id, ...scored(key, attempt.answers)],
        );
      }
      rescored = rows.length;
    }
    await audit(client, "exam.variant_updated", "exam_variant", variantId, {
      ...(isPublished === undefined ? {} : { isPublished }),
      ...(answerKey ? { changedTasks: Object.keys(answerKey), rescored } : {}),
    });
  });
  return getVariant(pool, variantId);
}

async function getAttempt(pool, attemptId) {
  await closeExpired(pool);
  const row = (await pool.query(
    `SELECT ${attemptColumns}, u.display_name, v.title, v.content, v.answer_key
       FROM exam_attempts AS a
       JOIN users AS u ON u.id = a.user_id
       JOIN exam_variants AS v ON v.id = a.variant_id
      WHERE a.id = $1`,
    [attemptId],
  )).rows[0];
  if (!row) throw new HttpError(404, "attempt_not_found", "Попытка не найдена");
  if (row.status === "active") throw new HttpError(409, "exam_active", "Ученик ещё пишет пробник");
  return {
    ...waitingItem(row),
    finishReason: row.finish_reason,
    content: row.content,
    part1: resultFor(row, row).part1,
    part2: PART2_TASKS.map((task) => ({
      n: task,
      answer: row.answers[task] || "",
      points: row.part2_scores[task] === undefined ? null : Number(row.part2_scores[task]),
      max: PART2_MAX[task],
      comment: row.part2_comments[task] || "",
    })),
    teacherComment: row.teacher_comment,
  };
}

async function review(pool, attemptId, { scores, comments, teacherComment, accept }, teacherId, audit) {
  for (const task of PART2_TASKS) {
    if (scores[task] === undefined && accept) {
      throw new HttpError(400, "scores_missing", `Поставьте баллы за задание ${task}`);
    }
    if (scores[task] > PART2_MAX[task]) {
      throw new HttpError(400, "score_too_high", `За задание ${task} можно поставить не больше ${PART2_MAX[task]}`);
    }
  }
  const total = PART2_TASKS.reduce((sum, task) => sum + (scores[task] || 0), 0);
  await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE exam_attempts
          SET part2_scores = $2::JSONB, part2_comments = $3::JSONB, teacher_comment = $4,
              part2_score = $5, status = $6::TEXT, reviewed_by = $7,
              reviewed_at = CASE WHEN $6::TEXT = 'accepted' THEN NOW() ELSE reviewed_at END,
              student_seen_at = NULL, updated_at = NOW()
        WHERE id = $1 AND status <> 'active'
        RETURNING user_id`,
      [attemptId, JSON.stringify(scores), JSON.stringify(comments), teacherComment,
        accept ? total : null, accept ? "accepted" : "submitted", teacherId],
    );
    if (!rows[0]) throw new HttpError(404, "attempt_not_found", "Попытка не найдена");
    await audit(client, accept ? "exam.reviewed" : "exam.review_saved", "exam_attempt", attemptId, {
      studentId: String(rows[0].user_id), ...(accept ? { part2Score: total } : {}),
    });
  });
  return getAttempt(pool, attemptId);
}

async function setRetake(pool, attemptId, allowed, audit) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE exam_attempts AS a SET retake_allowed = $2, updated_at = NOW()
        WHERE a.id = $1 AND a.status <> 'active'
          AND NOT EXISTS (SELECT 1 FROM exam_attempts AS later
                           WHERE later.user_id = a.user_id AND later.variant_id = a.variant_id
                             AND later.attempt_number > a.attempt_number)
        RETURNING a.user_id`,
      [attemptId, allowed],
    );
    if (!rows[0]) throw new HttpError(409, "retake_unavailable", "У ученика уже есть более новая попытка");
    await audit(client, "exam.retake_changed", "exam_attempt", attemptId, { studentId: String(rows[0].user_id), allowed });
    return { retakeAllowed: allowed };
  });
}

module.exports = {
  finish, getAttempt, getForStudent, getVariant, listAttempts, listForStudent,
  overview, review, saveAnswers, setRetake, start, updateVariant,
};
