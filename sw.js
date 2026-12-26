"use strict";

// Service worker: shows browser push notifications and opens the cabinet
// when one is clicked. It caches nothing, so the site always loads fresh.

const DEFAULT_TITLE = "ЕГЭ обществознание";
const SUBSCRIPTION_ENDPOINT = "/api/notifications/push/subscription";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Only paths on this site may be opened from a notification.
function safePath(value) {
    const text = typeof value === "string" ? value : "";
    return text.startsWith("/") && !text.startsWith("//") ? text : "/";
}

self.addEventListener("push", (event) => {
    let data = {};
    try {
        data = event.data ? event.data.json() : {};
    } catch {
        data = { body: event.data ? event.data.text() : "" };
    }
    // Every push must show a notification, or browsers revoke the permission.
    event.waitUntil(self.registration.showNotification(data.title || DEFAULT_TITLE, {
        body: data.body || "Новое уведомление в личном кабинете.",
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        tag: data.tag || undefined,
        lang: "ru",
        data: { url: safePath(data.url) }
    }));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const target = new URL(safePath(event.notification.data?.url), self.location.origin);
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const samePage = windows.find((client) => new URL(client.url).pathname === target.pathname);
        if (samePage) return samePage.focus();
        return self.clients.openWindow(target.href);
    })());
});

// The browser replaced the subscription: store the new one for the same user.
self.addEventListener("pushsubscriptionchange", (event) => {
    event.waitUntil((async () => {
        const key = event.oldSubscription?.options?.applicationServerKey;
        const subscription = event.newSubscription
            || (key && await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
        if (!subscription) return;
        await fetch(SUBSCRIPTION_ENDPOINT, {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify(subscription)
        });
    })().catch(() => undefined));
});
