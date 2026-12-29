"use strict";

// Puts the private quiz and course sources into one JSON file for backend/trainer.
//   node backend/scripts/build-trainer-data.js <private-data/trainer> <output.json>
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCES = ["topic-quizzes.js", "topic-quizzes-soc.js", "topic-quizzes-eco.js", "topic-quizzes-pol.js", "topic-quizzes-law.js", "second-part-course.js", "second-part-more-1.js", "second-part-more-2.js", "second-part-hacks.js", "second-part-constitution.js"];

function readSources(directory) {
  const window = {};
  const context = vm.createContext({ window });
  for (const name of SOURCES) vm.runInContext(fs.readFileSync(path.join(directory, name), "utf8"), context, { filename: name });
  return window;
}

function buildTrainerData(directory) {
  const window = readSources(directory);
  return { quizzes: window.EGE_TOPIC_QUIZZES, course: window.EGE_SECOND_PART_COURSE };
}

if (require.main === module) {
  const [directory, output] = process.argv.slice(2);
  if (!directory || !output) throw new Error("Usage: build-trainer-data.js <source directory> <output.json>");
  const data = buildTrainerData(directory);
  fs.writeFileSync(output, `${JSON.stringify(data)}\n`, { mode: 0o600 });
  console.log(`${Object.keys(data.quizzes).length} quizzes, ${data.course.tasks.filter((task) => task.questions).length} course tasks`);
}

module.exports = { buildTrainerData, readSources };
