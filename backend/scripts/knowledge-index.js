"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createPool } = require("./database");

const DATA_ROOT = path.resolve(__dirname, "../knowledge/data");

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_ROOT, name), "utf8"));
}

function reviewRows(document) {
  return document.sections.flatMap((section) => section.topics.flatMap((topic) => (
    topic.questions.map((question) => ({
      id: question.id,
      topicId: topic.id,
      topicTitle: topic.title,
      lesson: topic.lesson,
      question: question.question,
      aliases: question.aliases || [],
      keywords: question.keywords || [],
      shortAnswer: question.shortAnswer,
      explanation: question.explanation,
      sourceFile: question.source?.file || topic.source?.file,
      pages: question.source?.pages || [],
    }))
  )));
}

async function importKnowledge(client, reviewDocument, notesDocument) {
  const questions = reviewRows(reviewDocument);
  const chunks = notesDocument.chunks || [];
  const topicIds = [...new Set([
    ...questions.map((item) => item.topicId),
    ...chunks.map((item) => item.topicId),
  ])];
  if (!questions.length || !chunks.length || !topicIds.length) {
    throw new Error("Knowledge index source is empty");
  }

  await client.query("SELECT pg_advisory_xact_lock(hashtext('social-ege-knowledge-index'))");
  const { rows: materialRows } = await client.query(
    `SELECT id, legacy_key, topic_id
       FROM materials
      WHERE material_type = 'notes'
        AND (legacy_key = ANY($1::TEXT[]) OR topic_id = ANY($2::TEXT[]))`,
    [topicIds.map((id) => `topic:${id}:notes`), topicIds],
  );
  const materialByTopic = new Map();
  for (const row of materialRows) {
    const legacyTopic = String(row.legacy_key || "").match(/^topic:([^:]+):notes$/)?.[1];
    const topicId = legacyTopic || row.topic_id;
    if (topicId && !materialByTopic.has(topicId)) materialByTopic.set(topicId, row.id);
  }
  const missing = topicIds.filter((topicId) => !materialByTopic.has(topicId));
  if (missing.length) throw new Error(`Missing note materials for topics: ${missing.join(", ")}`);

  for (const item of questions) {
    await client.query(
      `INSERT INTO knowledge_questions (
         id, topic_id, topic_title, lesson, material_id, canonical_question,
         aliases, keywords, short_answer, explanation, source_file, source_pages
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::JSONB, $8::TEXT[], $9::JSONB, $10, $11, $12::INTEGER[])
       ON CONFLICT (id) DO UPDATE SET
         topic_id = EXCLUDED.topic_id,
         topic_title = EXCLUDED.topic_title,
         lesson = EXCLUDED.lesson,
         material_id = EXCLUDED.material_id,
         canonical_question = EXCLUDED.canonical_question,
         aliases = EXCLUDED.aliases,
         keywords = EXCLUDED.keywords,
         short_answer = EXCLUDED.short_answer,
         explanation = EXCLUDED.explanation,
         source_file = EXCLUDED.source_file,
         source_pages = EXCLUDED.source_pages,
         updated_at = NOW()`,
      [item.id, item.topicId, item.topicTitle, item.lesson, materialByTopic.get(item.topicId),
        item.question, JSON.stringify(item.aliases), item.keywords, JSON.stringify(item.shortAnswer),
        item.explanation, item.sourceFile, item.pages],
    );
  }

  for (const item of chunks) {
    await client.query(
      `INSERT INTO knowledge_note_chunks (
         id, material_id, topic_id, topic_title, subject, lesson,
         page, chunk_index, content
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         material_id = EXCLUDED.material_id,
         topic_id = EXCLUDED.topic_id,
         topic_title = EXCLUDED.topic_title,
         subject = EXCLUDED.subject,
         lesson = EXCLUDED.lesson,
         page = EXCLUDED.page,
         chunk_index = EXCLUDED.chunk_index,
         content = EXCLUDED.content,
         updated_at = NOW()`,
      [item.id, materialByTopic.get(item.topicId), item.topicId, item.topicTitle,
        item.subject, item.lesson, item.page, item.chunkIndex, item.content],
    );
  }

  await client.query("DELETE FROM knowledge_questions WHERE NOT (id = ANY($1::VARCHAR[]))", [questions.map((item) => item.id)]);
  await client.query("DELETE FROM knowledge_note_chunks WHERE NOT (id = ANY($1::VARCHAR[]))", [chunks.map((item) => item.id)]);
  return { topics: topicIds.length, questions: questions.length, chunks: chunks.length };
}

async function run() {
  const pool = createPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await importKnowledge(
      client,
      readJson("review-checklist.json"),
      readJson("notes-index.json"),
    );
    await client.query("COMMIT");
    console.log(`knowledge index: ${result.topics} topics, ${result.questions} questions, ${result.chunks} chunks`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((error) => {
    console.error("Knowledge index failed", { name: error.name, code: error.code, message: error.message });
    process.exitCode = 1;
  });
}

module.exports = { importKnowledge, readJson, reviewRows };
