"use strict";

const crypto = require("node:crypto");
const { withTransaction } = require("../lib/transaction");

function hashLinkToken(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

// Telegram passes a /start parameter of up to 64 characters [A-Za-z0-9_-].
// 24 random bytes give a 32-character base64url token.
async function createLinkToken(pool, userId, ttlMinutes) {
  const token = crypto.randomBytes(24).toString("base64url");
  const { rows } = await pool.query(
    `INSERT INTO telegram_link_tokens (token_hash, user_id, expires_at)
     VALUES ($1, $2, NOW() + make_interval(mins => $3::INT))
     RETURNING expires_at`,
    [hashLinkToken(token), userId, ttlMinutes],
  );
  return { token, expiresAt: rows[0].expires_at };
}

// Returns true when the token was valid and the chat is now linked.
async function consumeLinkToken(pool, token, chatId) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return false;
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT t.user_id
         FROM telegram_link_tokens t
         JOIN users u ON u.id = t.user_id AND u.account_status = 'active'
        WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > NOW()
        FOR UPDATE OF t`,
      [hashLinkToken(token)],
    );
    const userId = rows[0]?.user_id;
    if (!userId) return false;
    await client.query(
      "UPDATE telegram_link_tokens SET used_at = NOW() WHERE token_hash = $1",
      [hashLinkToken(token)],
    );
    // One chat belongs to one account and one account has one chat.
    await client.query(
      "DELETE FROM telegram_links WHERE user_id = $1 OR chat_id = $2",
      [userId, chatId],
    );
    await client.query(
      "INSERT INTO telegram_links (user_id, chat_id) VALUES ($1, $2)",
      [userId, chatId],
    );
    await client.query(
      `INSERT INTO audit_log (actor_user_id, action, target_type, target_id)
       VALUES ($1, 'telegram.linked', 'user', $2)`,
      [userId, String(userId)],
    );
    return true;
  });
}

async function unlinkUser(pool, userId) {
  return withTransaction(pool, async (client) => {
    const { rowCount } = await client.query("DELETE FROM telegram_links WHERE user_id = $1", [userId]);
    await cancelPending(client, userId);
    if (rowCount) {
      await client.query(
        `INSERT INTO audit_log (actor_user_id, action, target_type, target_id)
         VALUES ($1, 'telegram.unlinked', 'user', $2)`,
        [userId, String(userId)],
      );
    }
    return rowCount > 0;
  });
}

async function unlinkChat(pool, chatId) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      "DELETE FROM telegram_links WHERE chat_id = $1 RETURNING user_id",
      [chatId],
    );
    if (rows[0]) await cancelPending(client, rows[0].user_id);
    return rows.length > 0;
  });
}

async function cancelPending(client, userId) {
  await client.query(
    `UPDATE notification_outbox
        SET cancelled_at = NOW(), last_error = 'unlinked'
      WHERE recipient_user_id = $1 AND sent_at IS NULL AND cancelled_at IS NULL`,
    [userId],
  );
}

async function linkStatus(pool, userId) {
  const { rows } = await pool.query(
    "SELECT linked_at FROM telegram_links WHERE user_id = $1",
    [userId],
  );
  return { linked: Boolean(rows[0]), linkedAt: rows[0]?.linked_at || null };
}

module.exports = {
  consumeLinkToken,
  createLinkToken,
  hashLinkToken,
  linkStatus,
  unlinkChat,
  unlinkUser,
};
