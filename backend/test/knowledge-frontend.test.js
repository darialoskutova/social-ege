"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const state = require("../../frontend-state");

const ROOT = path.resolve(__dirname, "../..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "cabinet.css"), "utf8");

test("knowledge page has semantic search controls and all requested states", () => {
  const block = html.match(/<section class="page app-page knowledge-page"[\s\S]*?<section class="page app-page" id="practicePage"/)?.[0] || "";
  assert.match(block, /<h1>Спросить по конспектам<\/h1>/);
  assert.match(block, /<label for="knowledgeQuery">/);
  assert.match(block, /id="knowledgeQuery"[\s\S]*?minlength="3"[\s\S]*?maxlength="300"/);
  assert.match(block, /id="knowledgeSearchForm"/);
  assert.match(block, /role="status" aria-live="polite"/);
  assert.equal((block.match(/data-knowledge-example=/g) || []).length, 4);
  assert.match(html, /payload\.mode === "answer"/);
  assert.match(html, /payload\.mode === "choices"/);
  assert.match(html, /payload\.mode === "fragments"/);
  assert.match(html, /В конспектах ничего подходящего не найдено/);
  assert.doesNotMatch(block, /acceptanceCriteria|нейросет|ChatGPT|OpenAI|Claude|Gemini/i);
});
test("knowledge route survives refresh and has a cabinet navigation item", () => {
  assert.deepEqual(state.routeFromHash("#cabinet/knowledge"), { page: "knowledge" });
  assert.equal(state.hashForRoute({ page: "knowledge" }), "#cabinet/knowledge");
  assert.match(html, /data-page="knowledge"[\s\S]*?Спросить по конспектам/);
});

test("knowledge layouts wrap safely from desktop to small mobile widths", () => {
  assert.match(css, /#appView \.knowledge-search-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) auto/);
  assert.match(css, /#appView \.knowledge-results\s*\{[\s\S]*?min-width:\s*0/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?#appView \.knowledge-search-row\s*\{[\s\S]*?grid-template-columns:\s*1fr/);
  assert.doesNotMatch(css, /#appView #knowledgePage[\s\S]{0,500}(?:zoom\s*:|transform:\s*scale\()/);
});
