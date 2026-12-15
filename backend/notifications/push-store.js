"use strict";

// VAPID keys and browser push subscriptions in PostgreSQL.

const { generateVapidKeys, isAllowedPushEndpoint } = require("./web-push");

const MAX_SUBSCRIPTIONS_PER_USER = 10;
const KEY_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/;

// One key pair for the site, created on first start. Changing it would
// invalidate every subscription, so it is never rotated automatically.
async function loadVapidKeys(pool) {
  const existing = await pool.query("SELECT public_key, private_key_pem FROM web_push_keys WHERE id = 1");
  if (existing.rows[0]) {
    return { publicKey: existing.rows[0].public_key, privateKeyPem: existing.rows[0].private_key_pem };
  }
  const keys = generateVapidKeys();
  await pool.query(
    `INSERT INTO web_push_keys (id, public_key, private_key_pem) VALUES (1, $1, $2)
     ON CONFLICT (id) DO NOTHING`,
    [keys.publicKey, keys.privateKeyPem],
  );
  const stored = await pool.query("SELECT public_key, private_key_pem FROM web_push_keys WHERE id = 1");
  return { publicKey: stored.rows[0].public_key, privateKeyPem: stored.rows[0].private_key_pem };
}

function validSubscription(input) {
  const endpoint = typeof input?.endpoint === "string" ? input.endpoint.trim() : "";
  const p256dh = typeof input?.keys?.p256dh === "string" ? input.keys.p256dh.trim() : "";
  const auth = typeof input?.keys?.auth === "string" ? input.keys.auth.trim() : "";
  if (endpoint.length < 20 || endpoint.length > 1000 || !isAllowedPushEndpoint(endpoint)) return null;
  if (!KEY_PATTERN.test(p256dh) || p256dh.length < 80 || p256dh.length > 120) return null;
  if (!KEY_PATTERN.test(auth) || auth.length < 16 || auth.length > 40) return null;
  return { endpoint, p256dh, auth };
}

// The same browser signing in to another account moves its subscription.
async function saveSubscription(pool, userId, subscription) {
  await pool.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [userId, subscription.endpoint, subscription.p256dh, subscription.auth],
  );
  await pool.query(
    `DELETE FROM push_subscriptions
      WHERE user_id = $1 AND id NOT IN (
        SELECT id FROM push_subscriptions WHERE user_id = $1
         ORDER BY created_at DESC, id DESC LIMIT $2)`,
    [userId, MAX_SUBSCRIPTIONS_PER_USER],
  );
}

async function removeSubscription(pool, userId, endpoint) {
  const result = await pool.query(
    "DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2",
    [userId, endpoint],
  );
  return result.rowCount > 0;
}

async function subscriptionsFor(pool, userId) {
  const { rows } = await pool.query(
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1 ORDER BY id",
    [userId],
  );
  return rows;
}

async function countSubscriptions(pool, userId) {
  const { rows } = await pool.query(
    "SELECT COUNT(*)::INT AS count FROM push_subscriptions WHERE user_id = $1",
    [userId],
  );
  return rows[0]?.count || 0;
}

async function hasSubscription(pool, userId, endpoint) {
  const { rows } = await pool.query(
    "SELECT 1 FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2",
    [userId, endpoint],
  );
  return rows.length > 0;
}

module.exports = {
  countSubscriptions,
  hasSubscription,
  loadVapidKeys,
  removeSubscription,
  saveSubscription,
  subscriptionsFor,
  validSubscription,
};
