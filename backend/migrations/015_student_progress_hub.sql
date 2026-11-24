CREATE TABLE homework_review_scores (
    id BIGSERIAL PRIMARY KEY,
    submission_id BIGINT NOT NULL
        REFERENCES homework_submissions(id) ON DELETE CASCADE,
    file_revision INTEGER NOT NULL CHECK (file_revision > 0),
    score_percent SMALLINT NOT NULL CHECK (score_percent BETWEEN 0 AND 100),
    teacher_comment TEXT NOT NULL DEFAULT '',
    reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (submission_id, file_revision)
);

CREATE INDEX homework_review_scores_submission_idx
    ON homework_review_scores (submission_id, reviewed_at DESC, id DESC);

CREATE TABLE learning_errors (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_type VARCHAR(16) NOT NULL CHECK (source_type IN ('test', 'homework')),
    source_key VARCHAR(240),
    source_attempt_id BIGINT REFERENCES test_attempts(id) ON DELETE SET NULL,
    source_submission_id BIGINT REFERENCES homework_submissions(id) ON DELETE SET NULL,
    section_id VARCHAR(64) NOT NULL,
    topic_key VARCHAR(100) NOT NULL,
    ege_task_number SMALLINT CHECK (ege_task_number BETWEEN 1 AND 99),
    title VARCHAR(300) NOT NULL,
    question_text TEXT NOT NULL DEFAULT '',
    student_answer JSONB NOT NULL DEFAULT '[]'::JSONB,
    correct_answer JSONB NOT NULL DEFAULT '[]'::JSONB,
    teacher_comment TEXT NOT NULL DEFAULT '',
    occurrence_count INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count > 0),
    status VARCHAR(16) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'resolved')),
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    CHECK (topic_key ~ '^[a-z0-9_-]{1,100}$'),
    CHECK (jsonb_typeof(student_answer) = 'array'),
    CHECK (jsonb_typeof(correct_answer) = 'array'),
    CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);

CREATE UNIQUE INDEX learning_errors_automatic_question_idx
    ON learning_errors (user_id, source_type, source_key)
    WHERE source_key IS NOT NULL;
CREATE INDEX learning_errors_student_status_idx
    ON learning_errors (user_id, status, last_seen_at DESC, id DESC);

CREATE TABLE student_recommendations (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (CHAR_LENGTH(BTRIM(body)) BETWEEN 1 AND 4000),
    entity_type VARCHAR(24) CHECK (entity_type IN ('topic', 'material', 'test', 'homework', 'oral_question')),
    entity_key VARCHAR(240),
    status VARCHAR(16) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'completed')),
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    CHECK ((entity_type IS NULL AND entity_key IS NULL)
        OR (entity_type IS NOT NULL AND entity_key IS NOT NULL)),
    CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

CREATE INDEX student_recommendations_student_status_idx
    ON student_recommendations (user_id, status, created_at DESC, id DESC);

CREATE TABLE oral_question_statuses (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_key VARCHAR(80) NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('known', 'repeat')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, question_key),
    CHECK (question_key ~ '^[a-z0-9_-]{1,80}$')
);

CREATE INDEX oral_question_statuses_student_idx
    ON oral_question_statuses (user_id, status, updated_at DESC);

CREATE TABLE user_favorites (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entity_type VARCHAR(24) NOT NULL
        CHECK (entity_type IN ('material', 'term', 'plan', 'oral_question')),
    entity_key VARCHAR(240) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, entity_type, entity_key)
);

CREATE INDEX user_favorites_student_created_idx
    ON user_favorites (user_id, created_at DESC);
