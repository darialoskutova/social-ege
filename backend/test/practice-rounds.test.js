"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const rounds = require("../../practice-rounds");
const topics = require("../../data/course-topics");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../data/practice-games.js"), "utf8"), { window });
const bank = window.EGE_PRACTICE_GAMES_V2;

test("all eight standard rounds reuse the complete question bank and link errors to real topics", () => {
  const topicNumbers = new Set(topics.map(({lesson}) => Number(lesson)));
  assert.equal(Object.keys(bank).length, 8);
  for (const [key, game] of Object.entries(bank)) {
    const run = rounds.buildRun(bank, key, "standard", () => 0);
    assert.equal(run.questions.length, 15, key);
    assert.deepEqual(new Set(run.questions.map((entry) => entry.question)), new Set(game.questions));
    assert.ok(run.questions.every((entry) => topicNumbers.has(entry.topicNumber) && rounds.answerText(entry)), key);
    assert.equal(run.seconds, key === "speed" ? game.seconds : 0);
  }
});

test("matching preserves the pairs across three small boards and supports an untimed option", () => {
  const run = rounds.buildRun(bank, "speed", "relaxed", () => 0);
  assert.equal(run.seconds, 0);
  assert.deepEqual(run.boards.map((board) => board.length), [5, 5, 5]);
  assert.deepEqual(run.boards.flat(), run.questions);
  const before = bank.speed.questions[0].term;
  rounds.buildRun(bank, "speed", "standard", () => 0.7);
  assert.equal(bank.speed.questions[0].term, before);
});

test("the blitz has one 60-second budget and the tournament changes format after each stage", () => {
  const blitz = rounds.buildRun(bank, "fact", "blitz", () => 0);
  assert.equal(blitz.seconds, 60);
  assert.equal(blitz.questions.length, 15);
  const tournament = rounds.buildRun(bank, "economyCase", "tournament", () => 0);
  assert.equal(tournament.seconds, 0);
  assert.equal(tournament.stages.length, 3);
  assert.deepEqual(Array.from(new Set(tournament.questions.map(({stage,format}) => `${stage}:${format}`))), ["0:binary","1:odd","2:dual"]);
  for (const item of tournament.questions) {
    assert.ok(Object.values(bank).some((game) => game.questions.includes(item.question)));
    assert.ok(rounds.answerText(item));
  }
});
