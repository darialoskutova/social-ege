"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const state = require("../../frontend-state");
const { courseTopics } = require("../study-plan/course-catalog");

test("teacher checklist counts manually held lessons and actual submissions across the whole course", () => {
  const date = "2026-11-26T14:00:00Z";
  const checklist = state.buildTeacherChecklist(courseTopics, {
    completedLessonTopics: ["soc1", "eco17", "law56", "eco17", "removed-topic"],
    progress: [
      { topicId: "soc1", homeworkSubmittedAt: date, testCompletedAt: date, homeworkScorePercent: 0, testPercent: 0 },
      { topicId: "eco17", homeworkSubmittedAt: date, testCompletedAt: null },
      { topicId: "pol29", homeworkSubmittedAt: null, testCompletedAt: date },
      { topicId: "law56", homeworkSubmittedAt: null, testCompletedAt: null },
    ],
  });
  assert.equal(checklist.rows.length, 56);
  assert.equal(checklist.total, 168);
  assert.equal(checklist.completed, 7);
  assert.equal(checklist.percent, 4);
  assert.deepEqual(checklist.counts, { lesson: 3, homework: 2, test: 2 });
  const check = (id) => checklist.rows.find((row) => row.topic.id === id);
  assert.deepEqual([check("soc1").lesson, check("soc1").homework, check("soc1").test], [true, true, true]);
  assert.deepEqual([check("law56").lesson, check("law56").homework, check("law56").test], [true, false, false]);
  assert.equal(state.buildTeacherChecklist(courseTopics).percent, 0);
});

test("teacher review uses both assessed parts and keeps a weak part visible even when the other score is high", () => {
  const topics = [
    { topicId: "soc1", lesson: 1, testPercent: 30, homeworkScorePercent: 100 },
    { topicId: "soc2", lesson: 2, testPercent: 30, homeworkScorePercent: 55 },
    { topicId: "eco15", lesson: 15, testPercent: 100, homeworkScorePercent: 48 },
    { topicId: "pol29", lesson: 29, testPercent: null, homeworkScorePercent: 0 },
    { topicId: "law43", lesson: 43, testPercent: 70, homeworkScorePercent: null },
    { topicId: "law44", lesson: 44, testPercent: null, homeworkScorePercent: null },
  ];
  const ids = (options) => state.rankTopicsForReview(topics, options).map(({ topic }) => topic.topicId);
  assert.deepEqual(ids(), ["pol29", "soc2", "soc1", "eco15"]);
  assert.deepEqual(ids({ part: "test" }), ["soc1", "soc2"]);
  assert.deepEqual(ids({ part: "homework", threshold: 50 }), ["pol29", "eco15"]);
  assert.deepEqual(ids({ threshold: 80 }), ["pol29", "soc2", "soc1", "eco15", "law43"]);
});

test("the journal ranks only attempted topics by the newest scored result and retains the full history", () => {
  const topics = ["eco25", "pol41", "soc11", "law43", "soc14", "eco21"].map((id, index) => ({ id, lesson: index + 1 }));
  const attempt = (topicId, id, scorePercent, day) => ({ topicId, id, scorePercent, createdAt: `2026-11-${day}T12:00:00Z` });
  const attempts = [
    attempt("eco25", "1", 36, "17"), attempt("eco25", "2", 43, "18"),
    attempt("pol41", "3", 71, "17"), attempt("pol41", "4", 57, "18"),
    attempt("soc11", "5", 57, "18"), attempt("soc14", "6", 100, "18"),
    attempt("law43", "7", null, "18"),
  ];
  const results = state.buildTopicResults(topics, attempts);
  assert.deepEqual(results.map(({ topic, score }) => [topic.id, score]), [
    ["eco25", 43], ["pol41", 57], ["soc11", 57], ["soc14", 100],
  ]);
  assert.deepEqual(results[0].history.map((entry) => entry.scorePercent), [43, 36]);
  assert.deepEqual(results[1].history.map((entry) => entry.scorePercent), [57, 71]);
  assert.equal(results[2].history.length, 1);
  const updated = state.buildTopicResults(topics, [...attempts, attempt("eco25", "8", 85, "19"), attempt("eco21", "9", 0, "18")]);
  assert.deepEqual(updated.map(({ topic, score }) => [topic.id, score]), [
    ["eco21", 0], ["pol41", 57], ["soc11", 57], ["eco25", 85], ["soc14", 100],
  ]);
  assert.deepEqual(updated[3].history.map((entry) => entry.scorePercent), [85, 43, 36]);
});

test("journal displays only mistakes of that attempt and preserves the scoring mode and sequence of answers", () => {
  const attempt = {
    review: { questionResults: {
      set: { isCorrect: false, comparison: "set", submittedAnswers: ["A", "C"], acceptedAnswers: ["A", "B"] },
      order: { isCorrect: false, comparison: "ordered", submittedAnswers: ["231"], acceptedAnswers: ["123"] },
      right: { isCorrect: true, acceptedAnswers: ["never show here"] },
    } },
    incorrectQuestionIds: ["set", "right", "legacy"],
    submittedAnswers: { legacy: ["2", "1"] },
  };
  assert.deepEqual(state.latestMistakes(attempt), [
    { id: "set", comparison: "set", studentAnswers: ["A", "C"], acceptedAnswers: ["A", "B"] },
    { id: "order", comparison: "ordered", studentAnswers: ["231"], acceptedAnswers: ["123"] },
    { id: "legacy", comparison: null, studentAnswers: ["2", "1"], acceptedAnswers: [] },
  ]);
  assert.deepEqual(state.latestMistakes({}), []);
});

test("A-D: startup destination follows only the server session", () => {
  assert.equal(state.startupViewFor(null, ""), "public");
  assert.equal(state.startupViewFor(null, "#login"), "login");
  assert.equal(state.startupViewFor(null, "#cabinet/lesson/soc1/test"), "login");
  assert.equal(state.startupViewFor({ id: "1" }, ""), "cabinet");
  assert.equal(state.startupViewFor({ id: "1" }, "#cabinet/works"), "cabinet");
});

test("cabinet route keeps a non-personal section, topic and lesson panel", () => {
  const route = state.routeFromHash("#cabinet/lesson/soc2/test");
  assert.deepEqual(route, { page: "lesson", topicId: "soc2", panel: "test" });
  assert.equal(state.hashForRoute(route), "#cabinet/lesson/soc2/test");
  assert.deepEqual(state.routeFromHash("#cabinet/subjects/law"), { page: "subjects", subject: "law" });
});

test("F/G: a server draft takes priority and retains selected answers", () => {
  const draft = { testId: "test-01", values: { q1: ["2"], q2: ["Ответ"] }, answeredCount: 2 };
  const selected = state.selectTestState("test-01", { "test-01": draft }, [{ testId: "test-01", id: "8" }]);
  assert.equal(selected.kind, "draft");
  assert.deepEqual(selected.draft.values, draft.values);
});

test("H-N: the latest completed attempt is restored without creating a new one", () => {
  const attempts = [
    { id: "1", testId: "test-01", createdAt: "2026-09-01T10:00:00Z" },
    { id: "2", testId: "test-01", createdAt: "2026-10-01T10:00:00Z", scorePoints: 8 },
    { id: "3", testId: "test-02", createdAt: "2026-10-02T10:00:00Z" },
  ];
  const selected = state.selectTestState("test-01", {}, attempts);
  assert.equal(selected.kind, "completed");
  assert.equal(selected.attempt.id, "2");
  assert.equal(selected.history.length, 2);
  assert.equal(attempts.length, 3);
});

test("I-K: completed review restores answers, errors and score", () => {
  const testDefinition = { id: "test-01", totalPoints: 2 };
  const attempt = {
    testId: "test-01",
    scorePoints: 1,
    scoreTotal: 2,
    scorePercent: 50,
    submittedAnswers: { q1: ["A"], q2: ["ошибка"] },
    incorrectQuestionIds: ["q2"],
    review: {
      correctQuestions: 1,
      gradedQuestions: 2,
      ungradedPoints: 0,
      questionResults: {
        q1: { isCorrect: true, submittedAnswers: ["A"], acceptedAnswers: ["A"] },
        q2: { isCorrect: false, submittedAnswers: ["ошибка"], acceptedAnswers: ["B"] },
      },
    },
  };
  const restored = state.buildCompletedAttemptResult(testDefinition, attempt);
  assert.equal(restored.hasReviewData, true);
  assert.equal(restored.result.earnedPoints, 1);
  assert.equal(restored.result.totalPoints, 2);
  assert.equal(restored.result.percent, 50);
  assert.deepEqual(restored.result.questionResults.q1.submittedAnswers, ["A"]);
  assert.equal(restored.result.questionResults.q1.isCorrect, true);
  assert.equal(restored.result.questionResults.q2.isCorrect, false);
});

test("old completed attempts without answer details degrade safely", () => {
  const restored = state.buildCompletedAttemptResult(
    { id: "test-01", totalPoints: 10 },
    { testId: "test-01", scorePoints: 7, scoreTotal: 10, scorePercent: 70, submittedAnswers: {}, incorrectQuestionIds: [] },
  );
  assert.equal(restored.hasReviewData, false);
  assert.equal(restored.result.earnedPoints, 7);
  assert.deepEqual(restored.result.questionResults, {});
});

test("O/P: retry intent does not mutate or remove previous attempt history", () => {
  const attempts = [
    { id: "10", testId: "test-03", createdAt: "2026-10-01T10:00:00Z" },
    { id: "11", testId: "test-03", createdAt: "2026-10-02T10:00:00Z" },
  ];
  const before = JSON.stringify(attempts);
  state.selectTestState("test-03", {}, attempts);
  assert.equal(JSON.stringify(attempts), before);
  assert.equal(attempts.length, 2);
});

test("topic steps count persisted submissions regardless of points, grade, or review status", () => {
  const timestamp = "2026-12-04T12:00:00Z";
  assert.equal(state.topicSubmissionSteps().completed, 0);
  const testOnly = { topicId: "soc1", testCompletedAt: timestamp, homeworkSubmittedAt: null };
  const homeworkOnly = { topicId: "soc1", homeworkSubmittedAt: timestamp, testCompletedAt: null };
  assert.deepEqual(state.topicSubmissionSteps(testOnly), { completed: 1, testSubmitted: true, homeworkSubmitted: false });
  assert.deepEqual(state.topicSubmissionSteps(homeworkOnly), { completed: 1, testSubmitted: false, homeworkSubmitted: true });
  for (const [first, last] of [[testOnly, homeworkOnly], [homeworkOnly, testOnly]]) {
    const merged = state.mergeTopicSubmissionProgress(first, last);
    const reloaded = { ...merged, homeworkStatus: "submitted", homeworkScorePercent: null, progressPercent: 50 };
    assert.deepEqual(state.topicSubmissionSteps(reloaded), { completed: 2, testSubmitted: true, homeworkSubmitted: true });
  }
  assert.equal(state.topicSubmissionSteps({ ...homeworkOnly, homeworkScorePercent: 100 }).completed, 1);
});

test("the list of mock exams has its own address inside practice", () => {
  assert.deepEqual(state.routeFromHash("#cabinet/practice/mocks"), { page: "practice", view: "mocks" });
  assert.deepEqual(state.routeFromHash("#cabinet/practice/other"), { page: "practice" });
  assert.equal(state.hashForRoute({ page: "practice", view: "mocks" }), "#cabinet/practice/mocks");
  assert.equal(state.hashForRoute({ page: "practice", view: "" }), "#cabinet/practice");
  assert.equal(state.startupViewFor(null, "#cabinet/practice/mocks"), "login");
});

test("every practice screen has its own address and the arrow leads one level up", () => {
  for (const view of ["games", "library", "mocks", "constitution", "course", "course/21", "game/speed", "play/task23", "mock/law-1"]) {
    const hash = state.hashForRoute({ page: "practice", view });
    assert.equal(hash, `#cabinet/practice/${view}`);
    assert.deepEqual(state.routeFromHash(hash), { page: "practice", view });
  }
  assert.deepEqual(state.routeFromHash("#cabinet/practice/course/x"), { page: "practice" });
  const parent = (page, view) => state.parentRoute({ page, view });
  assert.deepEqual(parent("practice", "course/21"), { page: "practice", view: "course" });
  assert.deepEqual(parent("practice", "play/speed"), { page: "practice", view: "game/speed" });
  assert.deepEqual(parent("practice", "play/task23"), { page: "practice", view: "constitution" });
  assert.deepEqual(parent("practice", "mock/law-1"), { page: "practice", view: "mocks" });
  assert.deepEqual(parent("practice", "library"), { page: "practice", view: "" });
  assert.deepEqual(parent("practice", ""), { page: "dashboard" });
  assert.deepEqual(state.parentRoute({ page: "lesson", topicId: "soc2", panel: "quiz" }), { page: "lesson", topicId: "soc2", panel: "materials" });
  assert.deepEqual(state.parentRoute({ page: "lesson", topicId: "soc2", panel: "test" }), { page: "subjects" });
});

test("tabs of one screen are not separate steps of the browser history", () => {
  assert.equal(state.screenOf("#cabinet/lesson/soc2/test"), state.screenOf("#cabinet/lesson/soc2/homework"));
  assert.equal(state.screenOf("#cabinet/subjects/law"), state.screenOf("#cabinet/subjects/soc"));
  assert.notEqual(state.screenOf("#cabinet/lesson/soc2/quiz"), state.screenOf("#cabinet/lesson/soc2/materials"));
  assert.notEqual(state.screenOf("#cabinet/practice/course/21"), state.screenOf("#cabinet/practice/course"));
  assert.notEqual(state.screenOf(""), state.screenOf("#cabinet/dashboard"));
});
