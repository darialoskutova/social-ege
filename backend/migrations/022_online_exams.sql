-- Online mock exams: variants (loaded privately, never from the public
-- repository) and student attempts with a server-side deadline. Additive only.

CREATE TABLE IF NOT EXISTS exam_variants (
    id VARCHAR(60) PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{3,60}$'),
    title VARCHAR(120) NOT NULL,
    source_label VARCHAR(160) NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    duration_minutes INTEGER NOT NULL DEFAULT 210 CHECK (duration_minutes BETWEEN 1 AND 600),
    content JSONB NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    answer_key JSONB NOT NULL CHECK (jsonb_typeof(answer_key) = 'object'),
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exam_attempts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    variant_id VARCHAR(60) NOT NULL REFERENCES exam_variants(id) ON DELETE RESTRICT,
    attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number > 0),
    status VARCHAR(16) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'submitted', 'accepted')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deadline_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ,
    finish_reason VARCHAR(16) CHECK (finish_reason IN ('student', 'time')),
    answers JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(answers) = 'object'),
    part1_points JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(part1_points) = 'object'),
    part1_score INTEGER CHECK (part1_score BETWEEN 0 AND 100),
    part2_scores JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(part2_scores) = 'object'),
    part2_comments JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(part2_comments) = 'object'),
    part2_score INTEGER CHECK (part2_score BETWEEN 0 AND 100),
    teacher_comment TEXT NOT NULL DEFAULT '',
    reviewed_at TIMESTAMPTZ,
    reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    student_seen_at TIMESTAMPTZ,
    retake_allowed BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((status = 'active') = (finished_at IS NULL)),
    UNIQUE (user_id, variant_id, attempt_number)
);

-- One exam at a time.
CREATE UNIQUE INDEX IF NOT EXISTS exam_attempts_one_active_idx
    ON exam_attempts(user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS exam_attempts_status_idx
    ON exam_attempts(status, finished_at);
CREATE INDEX IF NOT EXISTS exam_attempts_variant_idx
    ON exam_attempts(variant_id);
