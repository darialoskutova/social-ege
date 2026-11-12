"use strict";

const path = require("node:path");
const fs = require("node:fs");

const DATA_DIRECTORY = path.join(__dirname, "data");
const MODES = Object.freeze({
  terms: { file: "terms.json", collection: "items" },
  plans: { file: "plans.json", collection: "points" },
});
const STOP_WORDS = new Set(["и", "в", "во", "на", "о", "об", "по", "к", "как", "для", "из", "с", "со"]);
const ENDINGS = [
  "иями", "ями", "ами", "ения", "ания", "ования", "ению", "анию", "ованию",
  "ого", "его", "ыми", "ими", "ами", "ями", "иях", "иям", "ях", "ах", "ям", "ам",
  "ому", "ему", "ия", "ий", "ый", "ой", "ая", "яя", "ое", "ее", "ие", "ые", "их", "ых",
  "ья", "ьи", "ью", "ия", "ию", "ием", "ией", "ии", "ий", "ие", "ию",
  "ов", "ев", "ей", "ам", "ям", "ах", "ях", "ом", "ем", "ою", "ею",
  "ами", "ями", "ым", "им", "ого", "его", "ую", "юю", "ом", "ем",
  "я", "а", "и", "ы", "ь", "й", "у", "ю", "ом", "ем", "е", "о",
];

function readDataset(mode) {
  const definition = MODES[mode];
  if (!definition) throw new TypeError(`Unknown reference mode: ${mode}`);
  const payload = JSON.parse(fs.readFileSync(path.join(DATA_DIRECTORY, definition.file), "utf8"));
  if (!Array.isArray(payload.entries)) throw new TypeError(`Invalid reference dataset: ${definition.file}`);
  return payload;
}

function normalize(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^а-яa-z0-9]+/gi, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function stemWord(word) {
  if (word.length <= 3) return word;
  for (const ending of ENDINGS) {
    if (word.endsWith(ending) && word.length - ending.length >= 3) {
      return word.slice(0, -ending.length);
    }
  }
  return word;
}

function stemTokens(value) {
  return normalize(value)
    .split(" ")
    .filter((word) => word && !STOP_WORDS.has(word))
    .map(stemWord);
}

function levenshtein(left, right) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitution = previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1);
      current[rightIndex] = Math.min(previous[rightIndex] + 1, current[rightIndex - 1] + 1, substitution);
      if (
        leftIndex > 1
        && rightIndex > 1
        && left[leftIndex - 1] === right[rightIndex - 2]
        && left[leftIndex - 2] === right[rightIndex - 1]
      ) {
        current[rightIndex] = Math.min(current[rightIndex], previous[rightIndex - 2] + 1);
      }
    }
    previous = current;
  }
  return previous[right.length];
}

function makeIndex(mode, payload) {
  return payload.entries.map((entry) => {
    const shortenedTitle = entry.title.replace(/\s+\([^()]*(?:\)|$)/u, "").trim();
    const names = [
      entry.title,
      ...(shortenedTitle && shortenedTitle !== entry.title ? [shortenedTitle] : []),
      ...(mode === "plans" ? entry.aliases : []),
    ];
    return {
      entry,
      names: names.map((name) => ({
        raw: name,
        normalized: normalize(name),
        stems: stemTokens(name),
      })),
    };
  });
}

const datasets = Object.fromEntries(Object.keys(MODES).map((mode) => {
  const payload = readDataset(mode);
  return [mode, { payload, index: makeIndex(mode, payload), byId: new Map(payload.entries.map((entry) => [entry.id, entry])) }];
}));

function scoreName(query, queryStems, name) {
  if (query === name.normalized) return { score: 1000, kind: "exact" };
  if (queryStems.length && queryStems.join(" ") === name.stems.join(" ")) return { score: 900, kind: "morphology" };
  if (queryStems.length && queryStems.every((token) => name.stems.includes(token))) {
    return { score: 760 - Math.max(0, name.stems.length - queryStems.length) * 5, kind: "related" };
  }
  if (name.normalized.includes(query)) return { score: 700, kind: "related" };
  if (queryStems.length && queryStems.every((queryToken) => name.stems.some((nameToken) => {
    if (queryToken === nameToken) return true;
    if (queryToken.length < 5 || nameToken.length < 5) return false;
    return levenshtein(queryToken, nameToken) <= 1;
  }))) return { score: 735, kind: "fuzzy" };
  if (query.length < 5 || name.normalized.length < 5) return null;
  const distance = levenshtein(query, name.normalized);
  const maximum = Math.min(3, Math.max(1, Math.floor(Math.max(query.length, name.normalized.length) * 0.16)));
  if (distance <= maximum) return { score: 520 - distance * 20, kind: "fuzzy" };
  return null;
}

function summary(entry, matchKind) {
  return {
    id: entry.id,
    title: entry.title,
    aliases: entry.aliases || [],
    priority: entry.priority,
    topic: entry.topic,
    matchKind,
  };
}

function search(mode, rawQuery, requestedLimit = 8) {
  const dataset = datasets[mode];
  if (!dataset) throw new TypeError(`Unknown reference mode: ${mode}`);
  const query = normalize(rawQuery);
  const queryStems = stemTokens(query);
  const limit = Math.min(8, Math.max(1, Number(requestedLimit) || 8));
  const ranked = [];
  for (const candidate of dataset.index) {
    let best = null;
    for (const name of candidate.names) {
      const score = scoreName(query, queryStems, name);
      if (score && (!best || score.score > best.score)) best = score;
    }
    if (best) ranked.push({ ...best, entry: candidate.entry });
  }
  ranked.sort((left, right) => (
    right.score - left.score
    || left.entry.title.localeCompare(right.entry.title, "ru")
    || left.entry.id.localeCompare(right.entry.id)
  ));
  const matches = ranked.slice(0, limit);
  const first = matches[0];
  const directId = first && ["exact", "morphology"].includes(first.kind) ? first.entry.id : null;
  return {
    mode,
    query: rawQuery,
    directId,
    ambiguous: !directId && matches.length > 1,
    results: matches.map((item) => summary(item.entry, item.kind)),
  };
}

function get(mode, id) {
  const entry = datasets[mode]?.byId.get(id);
  return entry ? structuredClone(entry) : null;
}

module.exports = {
  getPlan: (id) => get("plans", id),
  getTerm: (id) => get("terms", id),
  normalize,
  search,
  stemTokens,
};
