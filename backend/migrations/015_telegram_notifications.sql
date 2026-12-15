-- Telegram notifications: account links, one-time link tokens and an outbox.
-- Additive only: no existing table or row is changed.

CREATE TABLE IF NOT EXISTS telegram_links (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    chat_id BIGINT NOT NULL UNIQUE,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS telegram_link_tokens (
    token_hash CHAR(64) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS telegram_link_tokens_user_idx
    ON telegram_link_tokens(user_id, created_at DESC);

-- Notification text never contains message bodies, teacher comments or student
-- names: only the kind of event and non-personal titles (topic or mock name).
CREATE TABLE IF NOT EXISTS notification_outbox (
    id BIGSERIAL PRIMARY KEY,
    recipient_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(40) NOT NULL
        CHECK (kind IN ('submission_reviewed', 'teacher_message', 'student_submission',
                        'student_message', 'deadline_reminder')),
    dedupe_key VARCHAR(160) NOT NULL,
    body TEXT NOT NULL CHECK (CHAR_LENGTH(body) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    sent_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    last_error VARCHAR(80)
);

-- While a notification about the same thing is still waiting, a new event
-- does not add a second one (five quick messages give one notification).
CREATE UNIQUE INDEX IF NOT EXISTS notification_outbox_pending_dedupe_idx
    ON notification_outbox(recipient_user_id, dedupe_key)
    WHERE sent_at IS NULL AND cancelled_at IS NULL;

-- A deadline reminder is sent at most once per deadline value.
CREATE UNIQUE INDEX IF NOT EXISTS notification_outbox_deadline_once_idx
    ON notification_outbox(recipient_user_id, dedupe_key)
    WHERE kind = 'deadline_reminder';

CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
    ON notification_outbox(next_attempt_at, id)
    WHERE sent_at IS NULL AND cancelled_at IS NULL;
