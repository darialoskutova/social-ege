// Cloudflare Worker: relays the site's Telegram Bot API calls to
// api.telegram.org, because the Moscow server cannot reach Telegram directly.
//
// Settings (Worker → Settings → Variables and Secrets):
//   RELAY_SECRET  secret, the same value as TELEGRAM_RELAY_SECRET on the server
//   BOT_ID        plain text, the digits before ":" in the bot token
//
// Only POST /bot<BOT_ID>:<...>/<method> with the right secret is forwarded;
// everything else gets 404. Nothing is stored or logged here.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = /^\/bot(\d{5,15}):[A-Za-z0-9_-]{30,60}\/([A-Za-z]{3,40})$/.exec(url.pathname);
    if (request.method !== "POST" || !match || url.search) {
      return new Response("Not found", { status: 404 });
    }
    if (!env.RELAY_SECRET || !env.BOT_ID || match[1] !== env.BOT_ID
        || !timingSafeEqual(request.headers.get("x-relay-secret") || "", env.RELAY_SECRET)) {
      return new Response("Not found", { status: 404 });
    }
    const body = await request.text();
    if (body.length > 64 * 1024) {
      return new Response("Too large", { status: 413 });
    }
    const upstream = await fetch(`https://api.telegram.org${url.pathname}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  },
};

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
