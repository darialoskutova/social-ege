CREATE TABLE IF NOT EXISTS homework_submission_files (
    id BIGSERIAL PRIMARY KEY,
    submission_id BIGINT NOT NULL
        REFERENCES homework_submissions(id) ON DELETE CASCADE,
    file_revision INTEGER NOT NULL CHECK (file_revision > 0),
    position SMALLINT NOT NULL CHECK (position BETWEEN 0 AND 9),
    object_key VARCHAR(80) NOT NULL UNIQUE
        CHECK (object_key ~ '^[0-9a-f-]{36}\.(pdf|jpg|png)$'),
    original_filename VARCHAR(255) NOT NULL
        CHECK (CHAR_LENGTH(BTRIM(original_filename)) BETWEEN 1 AND 255),
    mime_type VARCHAR(100) NOT NULL
        CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (submission_id, file_revision, position)
);

CREATE INDEX IF NOT EXISTS homework_submission_files_submission_idx
    ON homework_submission_files (submission_id, file_revision, position);

INSERT INTO homework_submission_files (
    submission_id,
    file_revision,
    position,
    object_key,
    original_filename,
    mime_type,
    size_bytes,
    created_at
)
SELECT
    id,
    file_revision,
    0,
    object_key,
    original_filename,
    mime_type,
    size_bytes,
    submitted_at
FROM homework_submissions
WHERE object_key IS NOT NULL
  AND mime_type IS NOT NULL
  AND size_bytes IS NOT NULL
ON CONFLICT DO NOTHING;
