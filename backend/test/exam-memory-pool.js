"use strict";

// An in-memory stand-in for the few statements of backend/exams/service.js.
// `clock.now` moves the time, so a 210 minute exam ends at once.
const crypto = require("node:crypto");

const GRACE_MS = 30_000;
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

function createExamPool({ users, variants, tokens }) {
  const clock = { now: Date.now() };
  const db = { users, variants: variants.map((item) => ({ ...item })), attempts: [], audit: [] };
  let nextId = 1;
  const variantOf = (attempt) => db.variants.find((item) => item.id === attempt.variant_id);
  const userOf = (attempt) => db.users.find((item) => String(item.id) === String(attempt.user_id));
  const same = (left, right) => String(left) === String(right);
  const copy = (value) => structuredClone(value);

  const handlers = [
    ["FROM auth_sessions AS s", ([token]) => {
      const login = Object.keys(tokens).find((name) => hash(tokens[name]) === token);
      const user = db.users.find((item) => item.login === login);
      return user ? [{ ...user }] : [];
    }],
    ["WHERE a.status = 'active' AND a.deadline_at", ([userId]) => db.attempts
      .filter((item) => item.status === "active" && +item.deadline_at + GRACE_MS < clock.now && (userId === null || same(item.user_id, userId)))
      .map((item) => ({ id: item.id, answers: item.answers, answer_key: variantOf(item).answer_key }))],
    ["finished_at = deadline_at, finish_reason = 'time'", ([id, points, score]) => {
      const item = db.attempts.find((entry) => same(entry.id, id) && entry.status === "active");
      if (item) Object.assign(item, { status: "submitted", finished_at: item.deadline_at, finish_reason: "time", part1_points: JSON.parse(points), part1_score: score });
      return [];
    }],
    ["FROM exam_variants ORDER BY sort_order", () => db.variants.map((item) => ({ ...item, server_now: new Date(clock.now) }))],
    ["WHERE a.user_id = $1 ORDER BY a.variant_id", ([userId]) => db.attempts.filter((item) => same(item.user_id, userId))
      .sort((left, right) => left.variant_id.localeCompare(right.variant_id) || right.attempt_number - left.attempt_number)],
    ["content, answer_key, is_published, NOW()", ([id]) => db.variants.filter((item) => item.id === id).map((item) => ({ ...item, server_now: new Date(clock.now) }))],
    ["a.variant_id = $2 ORDER BY a.attempt_number DESC", ([userId, id]) => db.attempts
      .filter((item) => same(item.user_id, userId) && item.variant_id === id).sort((left, right) => right.attempt_number - left.attempt_number)],
    ["SET student_seen_at = NOW()", ([id]) => { db.attempts.find((item) => same(item.id, id)).student_seen_at = new Date(clock.now); return []; }],
    ["SELECT id, duration_minutes, is_published", ([id]) => db.variants.filter((item) => item.id === id)],
    ["a.variant_id = $2 OR a.status = 'active'", ([userId, id]) => db.attempts
      .filter((item) => same(item.user_id, userId) && (item.variant_id === id || item.status === "active"))
      .sort((left, right) => right.attempt_number - left.attempt_number).map((item) => ({ ...item, title: variantOf(item).title }))],
    ["INSERT INTO exam_attempts", ([userId, id, attemptNumber, minutes]) => {
      if (db.attempts.some((item) => same(item.user_id, userId) && item.status === "active")) throw Object.assign(new Error("duplicate"), { code: "23505" });
      db.attempts.push({
        id: nextId++, user_id: userId, variant_id: id, attempt_number: attemptNumber, status: "active",
        started_at: new Date(clock.now), deadline_at: new Date(clock.now + minutes * 60_000), finished_at: null, finish_reason: null,
        answers: {}, part1_points: {}, part1_score: null, part2_scores: {}, part2_comments: {}, part2_score: null,
        teacher_comment: "", reviewed_at: null, student_seen_at: null, retake_allowed: false,
      });
      return [];
    }],
    ["SET answers = answers ||", ([id, userId, answers]) => {
      const item = db.attempts.find((entry) => same(entry.id, id) && same(entry.user_id, userId) && entry.status === "active" && clock.now <= +entry.deadline_at + GRACE_MS);
      if (!item) return [];
      item.answers = { ...item.answers, ...JSON.parse(answers) };
      return [{ deadline_at: item.deadline_at, server_now: new Date(clock.now) }];
    }],
    ["AS in_time", ([id, userId]) => db.attempts.filter((item) => same(item.id, id) && same(item.user_id, userId))
      .map((item) => ({ ...item, answer_key: variantOf(item).answer_key, in_time: clock.now <= +item.deadline_at + GRACE_MS }))],
    ["finished_at = LEAST(NOW(), deadline_at)", ([id, answers, points, score]) => {
      const item = db.attempts.find((entry) => same(entry.id, id));
      Object.assign(item, {
        status: "submitted", finished_at: new Date(Math.min(clock.now, +item.deadline_at)), finish_reason: clock.now >= +item.deadline_at ? "time" : "student",
        answers: JSON.parse(answers), part1_points: JSON.parse(points), part1_score: score,
      });
      return [];
    }],
    ["WHERE u.role = 'student' AND", ([studentId]) => db.attempts
      .filter((item) => userOf(item).role === "student" && (studentId === null ? item.status !== "accepted" : same(item.user_id, studentId)))
      .map((item) => ({ ...item, display_name: userOf(item).display_name, title: variantOf(item).title }))],
    ["AS finished_count", () => db.variants.map((item) => ({ ...item, finished_count: db.attempts.filter((attempt) => attempt.variant_id === item.id && attempt.status !== "active" && userOf(attempt).role === "student").length }))],
    ["SELECT id, title, source_label, is_published, content", ([id]) => db.variants.filter((item) => item.id === id)],
    ["SELECT id, content, answer_key, is_published", ([id]) => db.variants.filter((item) => item.id === id)],
    ["UPDATE exam_variants SET is_published", ([id, isPublished, key]) => {
      Object.assign(db.variants.find((item) => item.id === id), { is_published: isPublished, answer_key: JSON.parse(key) });
      return [];
    }],
    ["SELECT id, answers FROM exam_attempts", ([id]) => db.attempts.filter((item) => item.variant_id === id && item.status !== "active")],
    ["SET part1_points = $2::JSONB, part1_score = $3", ([id, points, score]) => {
      Object.assign(db.attempts.find((item) => same(item.id, id)), { part1_points: JSON.parse(points), part1_score: score });
      return [];
    }],
    ["v.content, v.answer_key", ([id]) => db.attempts.filter((item) => same(item.id, id))
      .map((item) => ({ ...item, display_name: userOf(item).display_name, title: variantOf(item).title, content: variantOf(item).content, answer_key: variantOf(item).answer_key }))],
    ["SET part2_scores = $2::JSONB", ([id, scores, comments, comment, total, status]) => {
      const item = db.attempts.find((entry) => same(entry.id, id) && entry.status !== "active");
      if (!item) return [];
      Object.assign(item, {
        part2_scores: JSON.parse(scores), part2_comments: JSON.parse(comments), teacher_comment: comment, part2_score: total, status,
        reviewed_at: status === "accepted" ? new Date(clock.now) : item.reviewed_at, student_seen_at: null,
      });
      return [{ user_id: item.user_id }];
    }],
    ["SET retake_allowed = $2", ([id, allowed]) => {
      const item = db.attempts.find((entry) => same(entry.id, id) && entry.status !== "active");
      const later = item && db.attempts.some((entry) => same(entry.user_id, item.user_id) && entry.variant_id === item.variant_id && entry.attempt_number > item.attempt_number);
      if (!item || later) return [];
      item.retake_allowed = allowed;
      return [{ user_id: item.user_id }];
    }],
    ["INSERT INTO audit_log", ([actor, action, type, id, metadata]) => { db.audit.push({ actor, action, type, id, metadata: JSON.parse(metadata) }); return []; }],
  ];

  async function query(sql, values = []) {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return { rows: [] };
    const text = sql.replace(/\s+/g, " ");
    const handler = handlers.find(([part]) => text.includes(part));
    if (!handler) throw new Error(`Unexpected statement: ${text.slice(0, 120)}`);
    return { rows: copy(handler[1](values)) };
  }
  return { clock, db, query, connect: async () => ({ query, release() {} }) };
}

module.exports = { createExamPool };
