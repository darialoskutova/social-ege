#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const sourcePath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ROOT, "generated/review-checklists/review-checklist.json");
const outputPath = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(ROOT, "backend/knowledge/data/review-checklist.json");

const MANUAL_ALIASES = {
  "soc14-q01": ["что такое семья", "определение семьи", "семья как малая группа", "семья как социальный институт"],
  "soc14-q02": ["какие типы семьи выделяются по составу", "какие существуют типы семьи", "какие бывают семьи", "виды семьи", "типы семьи", "типы семей", "что такое нуклеарная семья", "что такое расширенная семья", "нуклеарная и расширенная семья", "чем отличается нуклеарная семья от расширенной"],
  "soc14-q03": ["функции семьи", "какие функции выполняет семья", "основные функции семьи"],
  "eco26-q03": ["виды безработицы", "типы безработицы", "какая бывает безработица", "причины безработицы"],
  "eco28-q01": ["что такое налог", "функции налогов", "определение налога"],
  "eco28-q02": ["прямые и косвенные налоги", "чем прямые налоги отличаются от косвенных", "системы налогообложения"],
  "eco28-q03": ["права налогоплательщика", "обязанности налогоплательщика"],
  "pol34-q01": ["разделение властей в россии", "место президента в системе власти", "государственная власть в рф"],
  "pol35-q01": ["полномочия президента", "полномочия президента рф", "какие полномочия у президента", "какие полномочия у президента рф"],
};

const STOP_WORDS = new Set([
  "без", "более", "быть", "вас", "всех", "выделены", "главное", "для", "его", "или", "какие",
  "какой", "как", "конспекте", "который", "менее", "между", "названы", "назовите", "не", "одному", "основные",
  "от", "по", "приведите", "при", "такое", "указанные", "указано", "чем", "что", "это", "является",
]);

function normalize(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/[^a-zа-я0-9]+/giu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function simpleAlias(question) {
  return String(question)
    .replace(/,?\s*(?:указанн[а-я]*|названн[а-я]*|выделенн[а-я]*)\s+в\s+конспекте/giu, "")
    .replace(/\s+в\s+конспекте/giu, "")
    .replace(/,\s*([?.!])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function keywordsFor(topic, question) {
  const answerLead = (question.shortAnswer || []).slice(0, 2).join(" ");
  const words = normalize(`${topic.title} ${question.question} ${answerLead}`).split(" ");
  const values = [];
  for (const word of words) {
    if (word.length < 4 || STOP_WORDS.has(word) || values.includes(word)) continue;
    values.push(word);
    if (values.length === 18) break;
  }
  return values;
}

function uniqueStrings(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = normalize(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
const sections = source.sections.map((section) => ({
  ...section,
  topics: section.topics.map((topic) => ({
    ...topic,
    questions: topic.questions.map((question) => {
      const simplified = simpleAlias(question.question);
      const aliases = uniqueStrings([
        ...(MANUAL_ALIASES[question.id] || []),
        ...(simplified !== question.question ? [simplified] : []),
      ]);
      return {
        ...question,
        aliases,
        keywords: keywordsFor(topic, question),
      };
    }),
  })),
}));

const topics = sections.flatMap((section) => section.topics);
const questions = topics.flatMap((topic) => topic.questions);
const output = {
  schemaVersion: 2,
  generatedFrom: path.relative(ROOT, sourcePath),
  sourcePolicy: source.sourcePolicy,
  statistics: {
    sections: sections.length,
    topics: topics.length,
    questions: questions.length,
    aliases: questions.reduce((sum, item) => sum + item.aliases.length, 0),
  },
  sections,
  unprocessedTopics: source.unprocessedTopics || [],
};

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
console.log(`knowledge review: ${output.statistics.topics} topics, ${output.statistics.questions} questions, ${output.statistics.aliases} aliases`);
