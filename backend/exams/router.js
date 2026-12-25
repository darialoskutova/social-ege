"use strict";

const express = require("express");
const { z } = require("zod");
const { requireAllowedOrigin, requireAuth, requireRole, requireSecureTransport } = require("../auth/middleware");
const { asyncHandler } = require("../lib/async-handler");
const { HttpError } = require("../lib/http-error");
const service = require("./service");

const MAX_TEXT = 10_000;
const numericId = z.string().regex(/^[1-9]\d{0,18}$/);
const variantId = z.string().regex(/^[a-z0-9-]{3,60}$/);

// Tasks 1-16 are digits ("0" is an empty cell of a matching task), 17-25 are texts.
const answersSchema = z.record(z.string().regex(/^(?:[1-9]|1\d|2[0-5])$/), z.string().max(MAX_TEXT))
  .superRefine((value, context) => {
    for (const [task, answer] of Object.entries(value)) {
      if (Number(task) <= 16 && !/^[0-6]{0,6}$/.test(answer)) {
        context.addIssue({ code: "custom", message: "Part 1 answers contain digits only" });
      }
    }
  })
  // PostgreSQL text cannot hold NUL.
  .transform((value) => Object.fromEntries(Object.entries(value).map(([task, answer]) => [task, answer.replaceAll("\u0000", "")])));
const answersBody = z.object({ answers: answersSchema }).strict();

const part2Task = z.string().regex(/^(?:1[7-9]|2[0-5])$/);
const reviewBody = z.object({
  scores: z.record(part2Task, z.number().int().min(0).max(6)),
  comments: z.record(part2Task, z.string().trim().max(4000)),
  teacherComment: z.string().trim().max(6000),
  accept: z.boolean(),
}).strict();
const variantBody = z.object({
  isPublished: z.boolean().optional(),
  answerKey: z.record(z.string().regex(/^(?:[1-9]|1[0-6])$/), z.string().regex(/^[1-6]{1,6}$/)).optional(),
}).strict().refine((value) => value.isPublished !== undefined || value.answerKey);
const retakeBody = z.object({ allowed: z.boolean() }).strict();

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "invalid_request", "Некорректные данные запроса");
  return result.data;
}

function protectedRouter(pool, config, ...guards) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(requireSecureTransport(config), requireAllowedOrigin(config), requireAuth(pool, config), ...guards);
  return router;
}

function createExamRouter(pool, config) {
  const router = protectedRouter(pool, config);
  const send = (handler) => asyncHandler(async (req, res) => res.json(await handler(req, req.auth.user)));

  router.get("/", send((req, user) => service.listForStudent(pool, user)));
  router.get("/:variantId", send((req, user) => service.getForStudent(
    pool, user, parse(variantId, req.params.variantId),
    req.query.attempt === undefined ? null : parse(numericId, req.query.attempt),
  )));
  router.post("/:variantId/start", send((req, user) => service.start(pool, user, parse(variantId, req.params.variantId))));
  router.patch("/attempts/:attemptId/answers", send((req, user) => service.saveAnswers(
    pool, user, parse(numericId, req.params.attemptId), parse(answersBody, req.body).answers,
  )));
  router.post("/attempts/:attemptId/finish", send((req, user) => service.finish(
    pool, user, parse(numericId, req.params.attemptId), parse(answersBody, req.body).answers,
  )));
  return router;
}

function createExamAdminRouter(pool, config) {
  const router = protectedRouter(pool, config, requireRole("admin"));
  const send = (handler) => asyncHandler(async (req, res) => {
    const audit = (client, action, targetType, targetId, metadata) => client.query(
      `INSERT INTO audit_log (actor_user_id, action, target_type, target_id, metadata)
       VALUES ($1, $2, $3, $4, $5::JSONB)`,
      [req.auth.user.id, action, targetType, String(targetId), JSON.stringify(metadata)],
    );
    res.json(await handler(req, audit));
  });

  router.get("/", send(() => service.overview(pool)));
  router.get("/students/:studentId", send(async (req) => ({
    attempts: await service.listAttempts(pool, { studentId: parse(numericId, req.params.studentId) }),
  })));
  router.get("/variants/:variantId", send((req) => service.getVariant(pool, parse(variantId, req.params.variantId))));
  router.patch("/variants/:variantId", send((req, audit) => service.updateVariant(
    pool, parse(variantId, req.params.variantId), parse(variantBody, req.body), audit,
  )));
  router.get("/attempts/:attemptId", send((req) => service.getAttempt(pool, parse(numericId, req.params.attemptId))));
  router.put("/attempts/:attemptId/review", send((req, audit) => service.review(
    pool, parse(numericId, req.params.attemptId), parse(reviewBody, req.body), req.auth.user.id, audit,
  )));
  router.put("/attempts/:attemptId/retake", send((req, audit) => service.setRetake(
    pool, parse(numericId, req.params.attemptId), parse(retakeBody, req.body).allowed, audit,
  )));
  return router;
}

module.exports = { createExamAdminRouter, createExamRouter };
