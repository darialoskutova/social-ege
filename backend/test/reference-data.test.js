"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "backend/reference/data");
const termsPayload = JSON.parse(fs.readFileSync(path.join(DATA, "terms.json"), "utf8"));
const plansPayload = JSON.parse(fs.readFileSync(path.join(DATA, "plans.json"), "utf8"));
const report = JSON.parse(fs.readFileSync(path.join(DATA, "import-report.json"), "utf8"));

function findEntry(entries, title) {
  const entry = entries.find((candidate) => candidate.title === title);
  assert.ok(entry, `Missing entry: ${title}`);
  return entry;
}

test("reference datasets come from the two exact private PDF revisions", () => {
  assert.equal(termsPayload.source.filename, "Признаки терминов (по темам).pdf");
  assert.equal(termsPayload.source.sha256, "3f64358feebc186cd877cf58be135f05e7afb589cd6d05b71a16ec3b190c570f");
  assert.equal(termsPayload.source.pages, 38);
  assert.equal(plansPayload.source.filename, "Планы (по темам)-2.pdf");
  assert.equal(plansPayload.source.sha256, "8abf5f3c62814f003e236424682e938895c30dd40f236a30085131d84c792bb7");
  assert.equal(plansPayload.source.pages, 101);
  assert.equal(report.sourcePdfsPublished, false);
  assert.equal(report.privateSourceDirectory, "outside the repository and web root (configured at build time)");
  assert.doesNotMatch(JSON.stringify(report), /\/Users\/daraloskutova/);
});

test("deterministic import contains complete structured collections", () => {
  assert.equal(termsPayload.entries.length, 262);
  assert.equal(termsPayload.entries.reduce((sum, entry) => sum + entry.items.length, 0), 1081);
  assert.equal(plansPayload.entries.length, 206);
  assert.equal(plansPayload.entries.reduce((sum, entry) => sum + entry.points.length, 0), 1048);
  assert.equal(plansPayload.entries.reduce((sum, entry) => sum + entry.points.reduce((inner, point) => inner + point.subpoints.length, 0), 0), 3081);
  const ids = [...termsPayload.entries, ...plansPayload.entries].map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(termsPayload.entries.every((entry) => entry.items.length && entry.topic.section && entry.topic.number));
  assert.ok(plansPayload.entries.every((entry) => entry.points.length && entry.topic.section && entry.topic.number));
});

test("personality and family term snapshots preserve the PDF wording and codes", () => {
  const personality = findEntry(termsPayload.entries, "Личность");
  assert.deepEqual(personality.items.map((item) => item.rawText), [
    "совокупность социально значимых качеств человека (БНГ8/21)",
    "предполагает включенность индивида в систему социальных связей и отношений (БГН8/21) / характеризует человека как активного участника общественной жизни (БГН6/15)",
    "формируется в процессе усвоения социальных норм и образцов, развивается на протяжении всей жизни человека (БГН8/21)",
    "предполагает наличие сознания, жизненных принципов и идеалов (БГН6/15), обладание приобретенными в течение жизни знаниями, умениями, навыками (БГН8/21)",
  ]);
  assert.deepEqual(personality.items[1].sourceCodes, ["БГН8/21", "БГН6/15"]);
  const family = findEntry(termsPayload.entries, "Семья");
  assert.equal(family.priority, "Самые важные");
  assert.deepEqual(family.items.map((item) => item.rawText), [
    "общность быта и бюджета, совместное хозяйство (БГН9/119; БГН6/92)",
    "брачные или родственные связи между ее членами (БГН9/119; БГН6/92)",
    "моральная и правовая ответственность супругов (БГН9/119)",
    "взаимная поддержка членами семьи друг друга, оказание моральной и финансовой поддержки",
  ]);
});

test("biosocial and family plan snapshots preserve numbering, aliases, and required points", () => {
  const biosocial = findEntry(plansPayload.entries, "Биосоциальная природа человека");
  assert.deepEqual(biosocial.points.map((point) => point.number), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(biosocial.points.map((point) => point.required), [true, true, true, true, false]);
  assert.deepEqual(biosocial.points[1].subpoints.map((item) => `${item.letter}) ${item.rawText}`), ["а) строение органов тела", "б) генетика и наследственность", "в) физиологические потребности"]);
  const family = findEntry(plansPayload.entries, "Семья в современном обществе");
  assert.deepEqual(family.aliases, ["Типы семей"]);
  assert.equal(family.points.length, 5);
  assert.deepEqual(family.points[2].subpoints.map((item) => item.rawText), ["традиционные и демократические", "полные и неполные", "нуклеарные и расширенные"]);
});

test("the repository does not publish either source PDF", () => {
  assert.equal(fs.existsSync(path.join(ROOT, "Признаки терминов (по темам).pdf")), false);
  assert.equal(fs.existsSync(path.join(ROOT, "Планы (по темам)-2.pdf")), false);
  const builder = fs.readFileSync(path.join(ROOT, "tools/build-reference-data.py"), "utf8");
  assert.doesNotMatch(builder, /https?:\/\/|fetch\(|requests\.|openai|anthropic|gemini/i);
});
