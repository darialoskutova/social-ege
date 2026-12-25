"use strict";

// Part 1 scoring as in the FIPI 2026 specification: 16 short answers, 28 points.
const ONE_POINT = new Set([1, 3, 9, 12]);
const MATCHING = new Set([3, 6, 13, 15]);
const PART1_TASKS = Array.from({ length: 16 }, (_, index) => index + 1);
const PART2_MAX = Object.freeze({ 17: 2, 18: 2, 19: 3, 20: 3, 21: 3, 22: 4, 23: 3, 24: 4, 25: 6 });
const PART2_TASKS = Object.keys(PART2_MAX).map(Number);

const maxPart1 = (task) => (ONE_POINT.has(task) ? 1 : 2);
const PART1_MAX_TOTAL = PART1_TASKS.reduce((sum, task) => sum + maxPart1(task), 0);
const PART2_MAX_TOTAL = PART2_TASKS.reduce((sum, task) => sum + PART2_MAX[task], 0);

// A matching answer keeps its positions: "0" stands for an empty cell.
function scoreMatching(task, key, answer) {
  if (!answer || answer.length > key.length) return 0;
  let wrong = 0;
  for (let index = 0; index < key.length; index += 1) {
    if (answer[index] !== key[index]) wrong += 1;
  }
  if (wrong === 0) return maxPart1(task);
  return wrong === 1 && maxPart1(task) === 2 ? 1 : 0;
}

// The order of digits does not matter: one wrong, extra or missing digit costs a point.
function scoreChoice(task, key, answer) {
  const right = new Set(key);
  const chosen = new Set(answer);
  if (!chosen.size) return 0;
  const extra = [...chosen].filter((digit) => !right.has(digit)).length;
  const missing = [...right].filter((digit) => !chosen.has(digit)).length;
  if (!extra && !missing) return maxPart1(task);
  return maxPart1(task) === 2 && extra <= 1 && missing <= 1 ? 1 : 0;
}

function scoreTask(task, key, answer) {
  const value = String(answer || "");
  return MATCHING.has(task) ? scoreMatching(task, key, value) : scoreChoice(task, key, value);
}

function scorePart1(answerKey, answers) {
  const points = {};
  let total = 0;
  for (const task of PART1_TASKS) {
    points[task] = scoreTask(task, String(answerKey[task]), answers[task]);
    total += points[task];
  }
  return { points, total };
}

module.exports = {
  MATCHING,
  PART1_MAX_TOTAL,
  PART1_TASKS,
  PART2_MAX,
  PART2_MAX_TOTAL,
  PART2_TASKS,
  maxPart1,
  scorePart1,
  scoreTask,
};
