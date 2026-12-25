"use strict";

const { z } = require("zod");
const { MATCHING, PART1_TASKS, PART2_MAX, maxPart1 } = require("./scoring");

const line = z.string().trim().min(1).max(6000);
const label = z.string().trim().min(1).max(200);
const figure = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("bars"),
    unit: z.string().max(10),
    groups: z.array(label).min(1).max(4),
    series: z.array(z.object({
      label,
      pattern: z.enum(["solid", "light", "horizontal", "vertical", "diagonal", "dashes", "grid"]),
      values: z.array(z.number().min(0).max(100)).min(1).max(4),
    }).strict()).min(1).max(8),
  }).strict(),
  z.object({
    type: z.literal("market"), curve: z.enum(["D", "S"]), shift: z.union([z.literal(1), z.literal(-1)]),
  }).strict(),
]);
const task = z.object({
  n: z.number().int().min(1).max(25),
  kind: z.enum(["pair", "choice", "match", "text"]),
  max: z.number().int().min(1).max(6),
  paras: z.array(line).min(1).max(8),
  after: z.array(line).max(3).optional(),
  options: z.array(line).min(4).max(8).optional(),
  left: z.array(line).length(5).optional(),
  right: z.array(line).min(2).max(6).optional(),
  leftTitle: z.string().max(200).optional(),
  rightTitle: z.string().max(200).optional(),
  figure: figure.optional(),
  lead: line.optional(),
}).strict();

const variantSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,60}$/),
  title: z.string().trim().min(1).max(120),
  sourceLabel: z.string().trim().max(160).default(""),
  sortOrder: z.number().int().min(0).max(10_000),
  durationMinutes: z.number().int().min(1).max(600),
  content: z.object({
    text: z.object({ paras: z.array(line).min(1).max(20), source: z.string().max(300) }).strict(),
    tasks: z.array(task).length(25),
  }).strict(),
  answerKey: z.record(z.string(), z.string().regex(/^[1-6]{1,6}$/)),
}).strict();

// Why a part 1 key does not fit its task, or null when it does.
function keyProblem(taskData, value) {
  const digits = String(value || "");
  if (!/^[1-6]{1,6}$/.test(digits)) return "нужны цифры от 1 до 6";
  if (MATCHING.has(taskData.n)) {
    if (digits.length !== taskData.left.length) return `нужно ${taskData.left.length} цифр по порядку букв`;
    return [...digits].some((digit) => Number(digit) > taskData.right.length) ? "такой цифры нет во втором столбце" : null;
  }
  if (new Set(digits).size !== digits.length) return "цифры не должны повторяться";
  if ([...digits].some((digit) => Number(digit) > taskData.options.length)) return "такого варианта ответа нет";
  if (taskData.n === 1 && digits.length !== 2) return "нужны ровно две цифры";
  return null;
}

function parseVariant(value) {
  const variant = variantSchema.parse(value);
  variant.content.tasks.forEach((item, index) => {
    const fail = (reason) => { throw new Error(`${variant.id}, task ${index + 1}: ${reason}`); };
    if (item.n !== index + 1) fail("wrong order");
    const part2 = item.n > 16;
    if ((item.kind === "text") !== part2) fail("wrong kind");
    if ((item.kind === "match") !== MATCHING.has(item.n)) fail("wrong kind");
    if (item.max !== (part2 ? PART2_MAX[item.n] : maxPart1(item.n))) fail("wrong maximum score");
    if (part2) return;
    if (item.kind === "match" ? !(item.left && item.right) : !item.options) fail("no options");
    const problem = keyProblem(item, variant.answerKey[item.n]);
    if (problem) fail(`answer key: ${problem}`);
  });
  if (Object.keys(variant.answerKey).length !== PART1_TASKS.length) throw new Error(`${variant.id}: 16 keys expected`);
  return variant;
}

module.exports = { keyProblem, parseVariant };
