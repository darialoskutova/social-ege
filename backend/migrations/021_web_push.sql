-- Browser (Web Push) notifications: one VAPID key pair for the site and the
-- push subscriptions of each signed-in browser. Additive only.

CREATE TABLE IF NOT EXISTS web_push_keys (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    public_key VARCHAR(100) NOT NULL,
    private_key_pem TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE CHECK (CHAR_LENGTH(endpoint) BETWEEN 20 AND 1000),
    p256dh VARCHAR(120) NOT NULL,
    auth VARCHAR(40) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_success_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
    ON push_subscriptions(user_id, created_at DESC);
