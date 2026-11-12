"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const state = require("../../frontend-state");

const ROOT = path.resolve(__dirname, "../..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "cabinet.css"), "utf8");

test("notes question UI is replaced by the signs and plans reference", () => {
  const block = html.match(/<section class="page app-page reference-page"[\s\S]*?<section class="page app-page" id="practicePage"/)?.[0] || "";
  assert.match(block, /<h1>Признаки и планы<\/h1>/);
  assert.match(block, /data-reference-mode="terms"/);
  assert.match(block, /data-reference-mode="plans"/);
  assert.match(block, /id="referenceQuery"[\s\S]*?minlength="2"[\s\S]*?maxlength="120"/);
  assert.match(block, /role="listbox"/);
  assert.match(block, /role="status" aria-live="polite"/);
  assert.doesNotMatch(block, /Спросить по конспектам|нейросет|ChatGPT|OpenAI|Claude|Gemini/i);
  assert.doesNotMatch(html, /\/knowledge\/search/);
});

test("reference route survives refresh and retains the existing cabinet route", () => {
  assert.deepEqual(state.routeFromHash("#cabinet/knowledge"), { page: "knowledge" });
  assert.equal(state.hashForRoute({ page: "knowledge" }), "#cabinet/knowledge");
  assert.match(html, /data-page="knowledge"[\s\S]*?Признаки и планы/);
});

test("reference UI renders structured entries, aliases, source badges, and copy", () => {
  assert.match(html, /function referenceEntryMarkup/);
  assert.match(html, /reference-source-codes/);
  assert.match(html, /Обязательный пункт/);
  assert.match(html, /Также в источнике/);
  assert.match(html, /data-reference-copy/);
  assert.match(html, /Выберите нужный вариант/);
  assert.match(html, /В справочнике этого нет/);
});

test("reference layouts wrap safely from desktop to small mobile widths", () => {
  assert.match(css, /#appView \.reference-search-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) auto/);
  assert.match(css, /#appView \.reference-results\s*\{[\s\S]*?min-width:\s*0/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?#appView \.reference-search-row\s*\{[\s\S]*?grid-template-columns:\s*1fr/);
  assert.doesNotMatch(css, /#appView #knowledgePage[\s\S]{0,500}(?:zoom\s*:|transform:\s*scale\()/);
});
