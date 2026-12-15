"use strict";

// Web Push without third-party packages (RFC 8030, RFC 8291 aes128gcm
// payload encryption, RFC 8292 VAPID). The push service (Google, Apple,
// Mozilla, Microsoft) only sees ciphertext; it cannot read the notification.

const crypto = require("node:crypto");

const RECORD_SIZE = 4096;
const MAX_PAYLOAD_BYTES = 3000;

// Push services we deliver to. Anything else is refused at subscription time,
// so a signed-in user cannot make the server POST to arbitrary hosts.
const PUSH_HOST_SUFFIXES = Object.freeze([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.yandex.ru",
  "push.yandex.net",
]);

function base64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

function fromBase64url(text) {
  return Buffer.from(String(text), "base64url");
}

function isAllowedPushEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

// P-256 key pair for VAPID. The public key is the 65-byte uncompressed point
// the browser needs as applicationServerKey.
function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const raw = Buffer.concat([Buffer.from([0x04]), fromBase64url(jwk.x), fromBase64url(jwk.y)]);
  return {
    publicKey: base64url(raw),
    privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }),
  };
}

function vapidAuthorization(endpoint, { publicKey, privateKeyPem, subject }, now = Date.now()) {
  const audience = new URL(endpoint).origin;
  const header = base64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = base64url(JSON.stringify({
    aud: audience,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: subject,
  }));
  const unsigned = `${header}.${claims}`;
  const signature = crypto.sign("sha256", Buffer.from(unsigned), {
    key: privateKeyPem,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${base64url(signature)}, k=${publicKey}`;
}

function hkdf(ikm, salt, info, length) {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length));
}

// RFC 8291: one aes128gcm record, no padding.
function encryptPayload(plaintext, { p256dh, auth }, { salt = crypto.randomBytes(16), serverKeys } = {}) {
  const uaPublic = fromBase64url(p256dh);
  const authSecret = fromBase64url(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04 || authSecret.length !== 16) {
    throw new Error("invalid_subscription_keys");
  }
  const ecdh = serverKeys || crypto.createECDH("prime256v1");
  if (!serverKeys) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hkdf(sharedSecret, authSecret, keyInfo, 32);
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([0x02])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

// Returns the push service's HTTP status; throws only on network errors.
// 201/200/202 delivered; 404/410 the subscription is gone.
function createPushSender(vapid, fetchImpl = globalThis.fetch) {
  return async function send(subscription, message, { ttlSeconds = 24 * 60 * 60, urgency = "normal" } = {}) {
    const payload = Buffer.from(JSON.stringify(message));
    if (payload.length > MAX_PAYLOAD_BYTES) throw new Error("payload_too_large");
    const response = await fetchImpl(subscription.endpoint, {
      method: "POST",
      headers: {
        authorization: vapidAuthorization(subscription.endpoint, vapid),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(ttlSeconds),
        urgency,
      },
      body: encryptPayload(payload, subscription),
      signal: AbortSignal.timeout(15_000),
    });
    await response.arrayBuffer().catch(() => null);
    return response.status;
  };
}

module.exports = {
  PUSH_HOST_SUFFIXES,
  createPushSender,
  encryptPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  vapidAuthorization,
};
