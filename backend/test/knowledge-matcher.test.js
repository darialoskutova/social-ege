"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const review = require("../knowledge/data/review-checklist.json");
const { decideMatch } = require("../knowledge/matcher");

const candidates = review.sections.flatMap((section) => section.topics.flatMap((topic) => (
  topic.questions.map((question) => ({ ...question, topicTitle: topic.title }))
)));

function match(query) {
  return decideMatch(query, candidates);
}

for (const [label, query] of [
  ["exact wording", "Какие типы семьи выделяются по составу?"],
  ["alias", "какие бывают семьи"],
  ["keywords", "виды семьи"],
  ["Russian word forms", "типы семей"],
]) {
  test(`${label} resolves to the checked family answer`, () => {
    const result = match(query);
    assert.equal(result.mode, "answer");
    assert.equal(result.ranked[0].candidate.id, "soc14-q02");
  });
}

test("a single generic word never becomes a confident answer", () => {
  assert.notEqual(match("виды").mode, "answer");
});
test("an ambiguous family query asks the student to choose", () => {
  const result = match("семья");
  assert.equal(result.mode, "choices");
  assert.ok(result.ranked.length >= 2);
  assert.ok(result.ranked.some((item) => item.candidate.id === "soc14-q02"));
  assert.ok(result.ranked.some((item) => item.candidate.id === "soc14-q03"));
});

test("unrelated multi-word query falls through to note search", () => {
  assert.equal(match("почему центральный банк повышает ключевую ставку").mode, "fallback");
});
