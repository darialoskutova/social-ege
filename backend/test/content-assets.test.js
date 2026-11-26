"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const indexText = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("every CMS-seeded section plan exists as a readable PDF", () => {
  const service = require("../materials/service");
  const plans = service.legacySeeds().filter((item) => item.type === "section_plan");
  assert.equal(plans.length, 4);
  assert.equal(indexText.includes("data-section-plan="), false);
  assert.match(indexText, /data-managed-library/);

  for (const { sectionId: section, legacyPath: href } of plans) {
    assert.equal(href, href.normalize("NFC"), `${section} path must use NFC`);
    assert.equal(path.isAbsolute(href), false);
    assert.equal(href.split("/").includes(".."), false);
    const file = path.join(root, href);
    assert.ok(fs.existsSync(file), `${href} exists`);
    assert.equal(fs.readFileSync(file).subarray(0, 4).toString("ascii"), "%PDF");
  }
});

test("every Law topic has its own DOCX connected as the second-part assignment", () => {
  const law = require("../../data/course-topics").filter((topic) => topic.subject === "law");
  const seeds = require("../materials/service").legacySeeds().filter((item) => item.sectionId === "law" && item.type === "homework");
  assert.equal(law.length, 14);
  assert.equal(seeds.length, law.length);

  for (const topic of law) {
    const href = `hw-law/ДЗ ${topic.lesson}. ${topic.title}.docx`;
    assert.equal(topic.homework, href);
    const material = seeds.find((item) => item.topicId === topic.id);
    assert.equal(material?.legacyKey, `topic:${topic.id}:homework`);
    assert.equal(material.scope, "topic");
    assert.equal(material.legacyPath, href);
    assert.deepEqual(fs.readFileSync(path.join(root, href)).subarray(0, 4), Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  }
});

test("landing keeps separate production photos for hero and about", () => {
  assert.match(indexText, /class="hero-photo"[\s\S]*?src="textbook\.webp"/);
  assert.match(indexText, /src="assets\/landing\/daria\.png"[\s\S]*?class="hero-photo"/);
  assert.match(indexText, /class="about-photo-paper"[\s\S]*?src="assets\/landing\/dasha2\.png"/);
  assert.ok(fs.existsSync(path.join(root, "assets/landing/daria.png")));
  assert.ok(fs.existsSync(path.join(root, "assets/landing/dasha2.png")));
});
