"use strict";

const STOP_WORDS = new Set([
  "а", "без", "бы", "бывает", "бывают", "в", "вам", "ваш", "во", "вот", "все", "всех",
  "где", "да", "для", "до", "его", "ее", "если", "есть", "же", "за", "и", "из", "или",
  "как", "какая", "какие", "какой", "когда", "который", "ли", "между", "на", "назовите",
  "не", "но", "о", "об", "от", "по", "при", "с", "со", "существует", "существуют", "такое",
  "у", "чем", "что", "это", "является",
]);

const SPECIAL_STEMS = [
  [/^сем(ья|ьи|ью|ье|ьей|ьям|ьями|ьях|ей|ейный|ейная|ейные|ейных)$/u, "семь"],
  [/^тип(ы|а|ов|ом|ами|ах)?$/u, "тип"],
  [/^вид(ы|а|ов|ом|ами|ах)?$/u, "вид"],
  [/^налог/u, "налог"],
  [/^полномоч/u, "полномоч"],
  [/^президент/u, "президент"],
  [/^безработ/u, "безработ"],
  [/^государств/u, "государств"],
  [/^нуклеар/u, "нуклеар"],
  [/^расширенн/u, "расширенн"],
  [/^косвен/u, "косвен"],
  [/^прям(ой|ая|ое|ые|ого|ому|ым|ых|ую|ыми)?$/u, "прям"],
];

const SUFFIXES = [
  "иями", "ями", "ами", "иями", "ого", "ему", "ому", "ими", "ыми", "иях", "ах", "ях",
  "ией", "иям", "ием", "ия", "ий", "ый", "ой", "ая", "яя", "ое", "ее", "ие", "ые",
  "ов", "ев", "ей", "ам", "ям", "ом", "ем", "ы", "и", "а", "я", "у", "ю", "е", "о",
];

function normalizeText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/[^a-zа-я0-9]+/giu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function stemToken(token) {
  for (const [pattern, stem] of SPECIAL_STEMS) {
    if (pattern.test(token)) return stem;
  }
  if (token.length < 5) return token;
  const suffix = SUFFIXES.find((item) => token.endsWith(item) && token.length - item.length >= 3);
  return suffix ? token.slice(0, -suffix.length) : token;
}

function significantTokens(value) {
  return [...new Set(normalizeText(value).split(" ")
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
    .map(stemToken)
    .filter(Boolean))];
}

function trigrams(value) {
  const compact = normalizeText(value).replaceAll(" ", "");
  if (compact.length < 3) return new Set(compact ? [compact] : []);
  const values = new Set();
  for (let index = 0; index <= compact.length - 3; index += 1) {
    values.add(compact.slice(index, index + 3));
  }
  return values;
}

function dice(left, right) {
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const item of left) if (right.has(item)) overlap += 1;
  return (2 * overlap) / (left.size + right.size);
}

function tokenScore(queryTokens, candidateTokens) {
  const left = new Set(queryTokens);
  const right = new Set(candidateTokens);
  return dice(left, right);
}

function candidatePhrases(candidate) {
  return [candidate.question, ...(candidate.aliases || [])].filter(Boolean);
}

function scoreCandidate(query, candidate) {
  const normalizedQuery = normalizeText(query);
  const queryTokens = significantTokens(query);
  if (!normalizedQuery || !queryTokens.length) return { score: 0, exact: false };

  const normalizedQuestion = normalizeText(candidate.question);
  const normalizedAliases = (candidate.aliases || []).map(normalizeText);
  if (normalizedAliases.includes(normalizedQuery)) return { score: 1, exact: true };
  if (normalizedQuestion === normalizedQuery) return { score: 0.99, exact: true };

  let phraseScore = 0;
  let fuzzyScore = 0;
  for (const phrase of candidatePhrases(candidate)) {
    phraseScore = Math.max(phraseScore, tokenScore(queryTokens, significantTokens(phrase)));
    if (queryTokens.length >= 2) fuzzyScore = Math.max(fuzzyScore, dice(trigrams(query), trigrams(phrase)));
  }

  const keywordTokens = significantTokens((candidate.keywords || []).join(" "));
  const topicTokens = significantTokens(candidate.topicTitle || "");
  const keywordScore = tokenScore(queryTokens, keywordTokens);
  const topicScore = tokenScore(queryTokens, topicTokens);
  const allCandidateTokens = new Set([
    ...significantTokens(candidate.question),
    ...keywordTokens,
    ...topicTokens,
  ]);
  const queryCovered = queryTokens.filter((token) => allCandidateTokens.has(token)).length / queryTokens.length;

  let score = Math.max(
    phraseScore * 0.88,
    keywordScore * 0.72,
    topicScore * 0.58,
    fuzzyScore * 0.62,
  );
  if (queryCovered === 1 && queryTokens.length >= 2) score = Math.max(score, 0.78);
  if (queryTokens.length === 1) score = Math.min(score, 0.54);
  return { score: Number(score.toFixed(4)), exact: false };
}

function rankCandidates(query, candidates) {
  return candidates
    .map((candidate) => ({ candidate, ...scoreCandidate(query, candidate) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score
      || left.candidate.question.localeCompare(right.candidate.question, "ru"));
}

function decideMatch(query, candidates) {
  const ranked = rankCandidates(query, candidates);
  const first = ranked[0];
  if (!first) return { mode: "fallback", ranked: [] };
  const second = ranked[1];
  const queryTokens = significantTokens(query);
  const gap = first.score - (second?.score || 0);

  if (first.exact || (first.score >= 0.76 && (gap >= 0.08 || first.score >= 0.9))) {
    return { mode: "answer", ranked: [first] };
  }

  const ambiguous = queryTokens.length === 1 || (second && gap < 0.14);
  if (first.score >= 0.42 && ambiguous) {
    const floor = Math.max(0.34, first.score - 0.18);
    return { mode: "choices", ranked: ranked.filter((item) => item.score >= floor).slice(0, 5) };
  }
  return { mode: "fallback", ranked };
}

module.exports = {
  decideMatch,
  normalizeText,
  rankCandidates,
  scoreCandidate,
  significantTokens,
  stemToken,
};
