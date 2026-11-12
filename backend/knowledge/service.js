"use strict";

const { decideMatch, significantTokens } = require("./matcher");

const QUESTION_LIMIT = 500;
const FRAGMENT_LIMIT = 5;

function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function rowCandidate(row) {
  return {
    id: row.id,
    question: row.canonical_question,
    aliases: parseJsonArray(row.aliases),
    keywords: Array.isArray(row.keywords) ? row.keywords : [],
    shortAnswer: parseJsonArray(row.short_answer),
    explanation: row.explanation,
    topicId: row.topic_id,
    topicTitle: row.topic_title,
    lesson: row.lesson,
    pages: Array.isArray(row.source_pages) ? row.source_pages : [],
    materialId: String(row.material_id),
  };
}

function publicAnswer(candidate) {
  return {
    id: candidate.id,
    question: candidate.question,
    shortAnswer: candidate.shortAnswer,
    explanation: candidate.explanation,
    topic: {
      id: candidate.topicId,
      title: candidate.topicTitle,
      lesson: candidate.lesson,
    },
    source: {
      page: candidate.pages[0] || null,
      pages: candidate.pages,
      downloadUrl: `/api/learning/materials/${candidate.materialId}/file`,
    },
  };
}

function snippet(content, query, maximum = 520) {
  const clean = String(content || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maximum) return clean;
  const normalized = clean.toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
  const tokens = significantTokens(query).filter((token) => token.length >= 3);
  const position = tokens.reduce((best, token) => {
    const found = normalized.indexOf(token);
    return found >= 0 && (best < 0 || found < best) ? found : best;
  }, -1);
  const start = Math.max(0, Math.min(clean.length - maximum, position < 0 ? 0 : position - 120));
  const prefix = start > 0 ? "…" : "";
  const suffix = start + maximum < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, start + maximum).trim()}${suffix}`;
}

async function loadCandidates(pool) {
  const { rows } = await pool.query(
    `SELECT q.id, q.topic_id, q.topic_title, q.lesson, q.material_id,
            q.canonical_question, q.aliases, q.keywords, q.short_answer,
            q.explanation, q.source_pages
       FROM knowledge_questions AS q
       JOIN materials AS m ON m.id = q.material_id
      WHERE m.status = 'published'
        AND m.material_type = 'notes'
      ORDER BY q.id
      LIMIT $1`,
    [QUESTION_LIMIT],
  );
  return rows.map(rowCandidate);
}

async function fallbackFragments(pool, query) {
  const { rows } = await pool.query(
    `WITH search AS (SELECT plainto_tsquery('russian', $1) AS query)
     SELECT c.id, c.topic_id, c.topic_title, c.lesson, c.page, c.content,
            c.material_id, ts_rank_cd(c.search_vector, search.query) AS rank
       FROM knowledge_note_chunks AS c
       JOIN materials AS m ON m.id = c.material_id
       CROSS JOIN search
      WHERE m.status = 'published'
        AND m.material_type = 'notes'
        AND search.query <> ''::tsquery
        AND c.search_vector @@ search.query
      ORDER BY rank DESC, c.topic_id, c.page, c.chunk_index
      LIMIT $2`,
    [query, FRAGMENT_LIMIT],
  );
  return rows.map((row) => ({
    id: row.id,
    topic: { id: row.topic_id, title: row.topic_title, lesson: row.lesson },
    source: {
      page: Number(row.page),
      downloadUrl: `/api/learning/materials/${row.material_id}/file`,
    },
    snippet: snippet(row.content, query),
  }));
}

async function search(pool, query) {
  const candidates = await loadCandidates(pool);
  const decision = decideMatch(query, candidates);
  if (decision.mode === "answer") {
    return { mode: "answer", query, answer: publicAnswer(decision.ranked[0].candidate) };
  }
  if (decision.mode === "choices") {
    return {
      mode: "choices",
      query,
      choices: decision.ranked.map((item) => publicAnswer(item.candidate)),
    };
  }
  const fragments = await fallbackFragments(pool, query);
  if (fragments.length) return { mode: "fragments", query, fragments };
  return { mode: "empty", query };
}

module.exports = {
  fallbackFragments,
  loadCandidates,
  publicAnswer,
  search,
  snippet,
};
