CREATE TABLE knowledge_questions (
    id VARCHAR(120) PRIMARY KEY,
    topic_id VARCHAR(100) NOT NULL,
    topic_title VARCHAR(300) NOT NULL,
    lesson VARCHAR(20) NOT NULL,
    material_id BIGINT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    canonical_question TEXT NOT NULL,
    aliases JSONB NOT NULL DEFAULT '[]'::JSONB,
    keywords TEXT[] NOT NULL DEFAULT '{}',
    short_answer JSONB NOT NULL,
    explanation TEXT NOT NULL,
    source_file TEXT NOT NULL,
    source_pages INTEGER[] NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (jsonb_typeof(aliases) = 'array'),
    CHECK (jsonb_typeof(short_answer) = 'array'),
    CHECK (jsonb_array_length(short_answer) > 0)
);

CREATE INDEX knowledge_questions_material_idx
    ON knowledge_questions(material_id, topic_id, id);

CREATE TABLE knowledge_note_chunks (
    id VARCHAR(180) PRIMARY KEY,
    material_id BIGINT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    topic_id VARCHAR(100) NOT NULL,
    topic_title VARCHAR(300) NOT NULL,
    subject VARCHAR(40) NOT NULL,
    lesson VARCHAR(20) NOT NULL,
    page INTEGER NOT NULL CHECK (page > 0),
    chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
    content TEXT NOT NULL CHECK (length(content) > 0),
    search_vector TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('russian', topic_title || ' ' || content)
    ) STORED,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (material_id, page, chunk_index)
);

CREATE INDEX knowledge_note_chunks_material_idx
    ON knowledge_note_chunks(material_id, topic_id, page, chunk_index);

CREATE INDEX knowledge_note_chunks_search_idx
    ON knowledge_note_chunks USING GIN(search_vector);
