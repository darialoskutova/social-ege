"use strict";

(function exposeFrontendState(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EGE_FRONTEND_STATE = api;
}(typeof globalThis === "object" ? globalThis : this, () => {
  const CABINET_PAGES = new Set(["dashboard", "progress", "subjects", "works", "knowledge", "practice", "admin"]);
  const LESSON_PANELS = new Set(["materials", "quiz", "test", "homework"]);
  const PRACTICE_VIEW = /^(games|library|mocks|constitution|course(\/\d+)?|(game|play|mock)\/[\w-]+)$/;

  function safeDecode(value) {
    try {
      return decodeURIComponent(value);
    } catch {
      return "";
    }
  }

  function routeFromHash(hash = "") {
    const parts = String(hash).replace(/^#/, "").split("/").map(safeDecode);
    if (parts[0] !== "cabinet") return { page: "dashboard" };
    if (parts[1] === "lesson") {
      return {
        page: "lesson",
        topicId: parts[2] || "",
        panel: LESSON_PANELS.has(parts[3]) ? parts[3] : "materials",
      };
    }
    if (parts[1] === "subjects") {
      return { page: "subjects", subject: parts[2] || "" };
    }
    const view = parts.slice(2).join("/");
    if (parts[1] === "practice" && PRACTICE_VIEW.test(view)) return { page: "practice", view };
    return { page: CABINET_PAGES.has(parts[1]) ? parts[1] : "dashboard" };
  }

  function hashForRoute(route = {}) {
    if (route.page === "lesson" && route.topicId) {
      const panel = LESSON_PANELS.has(route.panel) ? route.panel : "materials";
      return `#cabinet/lesson/${encodeURIComponent(route.topicId)}/${panel}`;
    }
    if (route.page === "subjects") {
      return route.subject
        ? `#cabinet/subjects/${encodeURIComponent(route.subject)}`
        : "#cabinet/subjects";
    }
    if (route.page === "practice" && PRACTICE_VIEW.test(route.view)) return `#cabinet/practice/${route.view}`;
    return `#cabinet/${CABINET_PAGES.has(route.page) ? route.page : "dashboard"}`;
  }

  // Tabs of one lesson and sections of the topic list belong to the same screen.
  function screenOf(hash) {
    const route = routeFromHash(hash);
    if (!String(hash).startsWith("#cabinet")) return String(hash);
    if (route.page === "subjects") return "subjects";
    if (route.page === "lesson") return `lesson/${route.topicId}/${route.panel === "quiz" ? "quiz" : ""}`;
    return hashForRoute(route);
  }

  // Where the arrow on the page leads when the student opened this screen by a direct link.
  function parentRoute({ page, view = "", panel, topicId } = {}) {
    if (page === "lesson") return panel === "quiz" ? { page, topicId, panel: "materials" } : { page: "subjects" };
    if (page !== "practice" || !view) return { page: "dashboard" };
    const [name, detail] = view.split("/");
    const parent = { game: "games", play: detail === "task23" ? "constitution" : `game/${detail}`, mock: "mocks", course: detail ? "course" : "" }[name];
    return { page, view: parent || "" };
  }

  function startupViewFor(user, hash = "") {
    if (user) return "cabinet";
    return hash === "#login" || String(hash).startsWith("#cabinet/") ? "login" : "public";
  }

  function selectTestState(testId, drafts = {}, attempts = []) {
    const draft = drafts?.[testId];
    if (draft?.values && typeof draft.values === "object") {
      return { kind: "draft", draft };
    }

    const history = (Array.isArray(attempts) ? attempts : [])
      .filter((attempt) => attempt?.testId === testId)
      .slice()
      .sort((left, right) => {
        const timeDifference = Date.parse(right.createdAt || "") - Date.parse(left.createdAt || "");
        if (Number.isFinite(timeDifference) && timeDifference !== 0) return timeDifference;
        return Number(right.id || 0) - Number(left.id || 0);
      });
    return history.length
      ? { kind: "completed", attempt: history[0], history }
      : { kind: "new", history: [] };
  }

  function buildCompletedAttemptResult(test, attempt) {
    const review = attempt?.review && typeof attempt.review === "object" ? attempt.review : null;
    const questionResults = review?.questionResults && typeof review.questionResults === "object"
      ? review.questionResults
      : {};
    const hasReviewData = Object.keys(questionResults).length > 0;

    const earnedPoints = Number.isInteger(attempt?.scorePoints) ? attempt.scorePoints : null;
    const totalPoints = Number.isInteger(attempt?.scoreTotal) ? attempt.scoreTotal : null;
    const percent = attempt?.scorePercent !== null
      && attempt?.scorePercent !== undefined
      && Number.isFinite(Number(attempt.scorePercent))
      ? Number(attempt.scorePercent)
      : null;

    return {
      hasReviewData,
      result: {
        earnedPoints,
        totalPoints,
        percent,
        correctQuestions: hasReviewData ? Number(review.correctQuestions) : null,
        gradedQuestions: hasReviewData ? Number(review.gradedQuestions) : null,
        ungradedPoints: hasReviewData
          ? Number(review.ungradedPoints || 0)
          : totalPoints === null ? 0 : Math.max(0, Number(test?.totalPoints || 0) - totalPoints),
        questionResults,
      },
    };
  }

  function scoreOf(attempt) {
    const score = attempt?.scorePercent;
    return score !== null && score !== undefined && score !== "" && Number.isFinite(Number(score))
      ? Number(score) : null;
  }

  function buildTopicResults(topics, attempts) {
    const byTopic = new Map();
    for (const attempt of attempts) {
      if (scoreOf(attempt) === null) continue;
      if (!byTopic.has(attempt.topicId)) byTopic.set(attempt.topicId, []);
      byTopic.get(attempt.topicId).push(attempt);
    }
    return topics.flatMap((topic) => {
      const history = byTopic.get(topic.id);
      if (!history?.length) return [];
      history.sort((left, right) => {
        const difference = Date.parse(right.createdAt) - Date.parse(left.createdAt);
        if (Number.isFinite(difference) && difference) return difference;
        const a = String(left.id);
        const b = String(right.id);
        return b.length - a.length || b.localeCompare(a);
      });
      return [{ topic, latest: history[0], score: scoreOf(history[0]), history }];
    }).sort((left, right) => left.score - right.score || Number(left.topic.lesson) - Number(right.topic.lesson));
  }

  function latestMistakes(attempt) {
    const results = attempt?.review?.questionResults || {};
    const ids = new Set([
      ...Object.keys(results).filter((id) => results[id]?.isCorrect === false),
      ...(attempt?.incorrectQuestionIds || []).filter((id) => !Object.hasOwn(results, id)),
    ]);
    return [...ids].map((id) => ({
      id,
      studentAnswers: results[id]?.submittedAnswers || attempt.submittedAnswers?.[id] || [],
      acceptedAnswers: results[id]?.acceptedAnswers || [],
      comparison: results[id]?.comparison || null,
    }));
  }

  function rankTopicsForReview(topics, { part = "both", threshold = 70 } = {}) {
    return topics.flatMap((topic) => {
      const results = part === "test" ? [topic.testPercent]
        : part === "homework" ? [topic.homeworkScorePercent]
        : [topic.testPercent, topic.homeworkScorePercent];
      const scores = results.filter((score) => Number.isFinite(score) && score >= 0 && score <= 100);
      if (!scores.length) return [];
      const lowest = Math.min(...scores);
      if (lowest >= threshold) return [];
      const average = scores.reduce((total, score) => total + score, 0) / scores.length;
      return [{ topic, lowest, average }];
    }).sort((left, right) => left.lowest - right.lowest || left.average - right.average
      || Number(left.topic.lesson) - Number(right.topic.lesson));
  }

  function topicSubmissionSteps(progress = {}) {
    const testSubmitted = Boolean(progress.testCompletedAt);
    const homeworkSubmitted = Boolean(progress.homeworkSubmittedAt);
    return { testSubmitted, homeworkSubmitted, completed: Number(testSubmitted) + Number(homeworkSubmitted) };
  }

  function mergeTopicSubmissionProgress(previous, incoming) {
    // Concurrent submissions can return in reverse order. Submission timestamps are sticky on the server.
    return {
      ...previous,
      ...incoming,
      testCompletedAt: previous?.testCompletedAt || incoming.testCompletedAt,
      homeworkSubmittedAt: previous?.homeworkSubmittedAt || incoming.homeworkSubmittedAt,
    };
  }

  function buildTeacherChecklist(topics, { progress = [], completedLessonTopics = [] } = {}) {
    const byTopic = new Map(progress.map((entry) => [entry.topicId, entry]));
    const lessons = new Set(completedLessonTopics);
    const rows = topics.map((topic) => ({
      topic,
      lesson: lessons.has(topic.id),
      homework: Boolean(byTopic.get(topic.id)?.homeworkSubmittedAt),
      test: Boolean(byTopic.get(topic.id)?.testCompletedAt),
    }));
    const counts = {
      lesson: rows.filter((row) => row.lesson).length,
      homework: rows.filter((row) => row.homework).length,
      test: rows.filter((row) => row.test).length,
    };
    const completed = counts.lesson + counts.homework + counts.test;
    const total = rows.length * 3;
    return { rows, counts, completed, total, percent: total ? Math.round(completed / total * 100) : null };
  }

  return {
    buildCompletedAttemptResult,
    buildTeacherChecklist,
    buildTopicResults,
    hashForRoute,
    latestMistakes,
    mergeTopicSubmissionProgress,
    parentRoute,
    rankTopicsForReview,
    routeFromHash,
    screenOf,
    selectTestState,
    startupViewFor,
    topicSubmissionSteps,
  };
}));
