CREATE TABLE student_lesson_checkmarks (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    topic_key VARCHAR(100) NOT NULL CHECK (topic_key ~ '^[a-z0-9_-]{1,100}$'),
    marked_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, topic_key)
);
