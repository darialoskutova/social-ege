"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "../..");
const indexHtml = fs.readFileSync(path.join(projectRoot, "index.html"), "utf8");
const offerHtml = fs.readFileSync(path.join(projectRoot, "offer.html"), "utf8");
const privacyHtml = fs.readFileSync(path.join(projectRoot, "privacy.html"), "utf8");

function price(source, format) {
  const pattern = new RegExp(
    `data-price-format=["']${format}["'][^>]*>[\\s\\S]{0,180}?([0-9][0-9\\s\\u00a0]*)\\s*(?:₽|руб)`,
  );
  const match = source.match(pattern);
  assert.ok(match, `price for ${format} is present`);
  return Number(match[1].replace(/[^0-9]/g, ""));
}

test("A-E: landing and offer expose the same current prices", () => {
  const expected = { individual: 4000, group: 1500, support: 4000 };
  const read = (source) => Object.fromEntries(
    Object.keys(expected).map((format) => [format, price(source, format)]),
  );
  assert.deepEqual(read(indexHtml), expected);
  assert.deepEqual(read(offerHtml), expected);
  // Exactly these three formats are sold; the group is limited to 4 people.
  assert.equal(indexHtml.match(/data-price-format=/g).length, 3);
  assert.equal(offerHtml.match(/data-price-format=/g).length, 3);
  assert.match(indexHtml, /До&nbsp;4 человек/);
  assert.match(offerHtml, /в группе до 4 человек/);
});

test("privacy policy matches structured identity and conditional homework file uploads", () => {
  assert.match(privacyHtml, /фамилия, имя, отчество — если указано, логин/);
  assert.match(privacyHtml, /сведения о прикрепляемых файлах,[^;]+; при использовании функции загрузки файлов — файлы домашних работ/);
  assert.doesNotMatch(privacyHtml, /В обязательном профиле Ученика не запрашиваются ФИО/);
  assert.doesNotMatch(privacyHtml, /Основная база личного кабинета и файлы домашних заданий размещаются/);
});
