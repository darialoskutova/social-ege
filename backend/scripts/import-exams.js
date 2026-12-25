"use strict";

// Loads exam variants from private JSON files:
//   node scripts/import-exams.js <directory> [--check]
// New variants stay hidden until the teacher opens them. A variant that already
// exists gets new texts, but keeps its visibility and the keys edited in the panel.
const fs = require("node:fs");
const path = require("node:path");
const { parseVariant } = require("../exams/variant-schema");

function readVariants(directory) {
  const names = fs.readdirSync(directory).filter((name) => /^[a-z0-9-]+\.json$/.test(name)).sort();
  if (!names.length) throw new Error("No exam files found");
  const variants = names.map((name) => parseVariant(JSON.parse(fs.readFileSync(path.join(directory, name), "utf8"))));
  if (new Set(variants.map((variant) => variant.id)).size !== variants.length) throw new Error("Repeated variant id");
  return variants;
}

async function importVariants(pool, variants) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const variant of variants) {
      await client.query(
        `INSERT INTO exam_variants
           (id, title, source_label, sort_order, duration_minutes, content, answer_key)
         VALUES ($1, $2, $3, $4, $5, $6::JSONB, $7::JSONB)
         ON CONFLICT (id) DO UPDATE
            SET title = EXCLUDED.title, source_label = EXCLUDED.source_label,
                sort_order = EXCLUDED.sort_order, duration_minutes = EXCLUDED.duration_minutes,
                content = EXCLUDED.content, updated_at = NOW()`,
        [variant.id, variant.title, variant.sourceLabel, variant.sortOrder, variant.durationMinutes,
          JSON.stringify(variant.content), JSON.stringify(variant.answerKey)],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function run() {
  const [directory, flag] = process.argv.slice(2);
  if (!directory) throw new Error("Usage: node scripts/import-exams.js <directory> [--check]");
  const variants = readVariants(path.resolve(directory));
  if (flag !== "--check") {
    const pool = require("./database").createPool();
    try { await importVariants(pool, variants); } finally { await pool.end(); }
  }
  console.log(`${flag === "--check" ? "checked" : "imported"}: ${variants.length}`);
}

if (require.main === module) {
  run().catch((error) => {
    console.error("Exam import failed", { name: error.name, code: error.code, message: error.message });
    process.exitCode = 1;
  });
}

module.exports = { importVariants, readVariants };
