"use strict";

// "Уведомления в Telegram" block for the student cabinet and the teacher panel.
// Renders into every element with [data-telegram-connect]. The block stays
// hidden when the backend has no bot configured or the user is signed out.
(function telegramConnect() {
    const ENDPOINT = "/api/notifications/telegram";
    let state = { available: false, linked: false, linkedAt: null };
    let pendingLink = null;
    let busy = false;
    let errorText = "";

    async function request(path, method = "GET") {
        const response = await fetch(`${ENDPOINT}${path}`, {
            method,
            credentials: "same-origin",
            headers: { accept: "application/json" }
        });
        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
        if (!response.ok) {
            const error = new Error(payload?.error?.code || "request_failed");
            error.status = response.status;
            error.userMessage = payload?.error?.message || "";
            throw error;
        }
        return payload;
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function formatDate(value, withTime = false) {
        if (!value) return "";
        return new Intl.DateTimeFormat("ru-RU", withTime
            ? { hour: "2-digit", minute: "2-digit" }
            : { day: "numeric", month: "long" }).format(new Date(value));
    }

    function button(label, onClick, variant = "primary") {
        const node = element("button", `telegram-connect__button telegram-connect__button--${variant}`, label);
        node.type = "button";
        node.disabled = busy;
        node.addEventListener("click", onClick);
        return node;
    }

    function renderInto(root) {
        root.replaceChildren();
        root.hidden = !state.available;
        if (!state.available) return;

        const copy = element("div", "telegram-connect__copy");
        copy.append(element("p", "telegram-connect__eyebrow", "Уведомления"));
        copy.append(element("h2", "telegram-connect__title", "Telegram"));
        const actions = element("div", "telegram-connect__actions");
        const audience = root.dataset.telegramConnect === "teacher"
            ? "Новые работы и сообщения учеников придут вам в Telegram."
            : "Проверка работ, ответы преподавателя и напоминания о дедлайнах — сразу в Telegram.";

        if (state.linked) {
            root.classList.add("is-linked");
            copy.append(element("p", "telegram-connect__text",
                `✓ Подключено${state.linkedAt ? ` с ${formatDate(state.linkedAt)}` : ""}. ${audience}`));
            actions.append(button("Отключить", disconnect, "secondary"));
        } else if (pendingLink) {
            root.classList.remove("is-linked");
            copy.append(element("p", "telegram-connect__text",
                `Откройте бота и нажмите «Запустить». Ссылка действует до ${formatDate(pendingLink.expiresAt, true)}.`));
            const link = element("a", "telegram-connect__button telegram-connect__button--primary", "Открыть Telegram →");
            link.href = pendingLink.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            actions.append(link, button("Проверить подключение", refresh, "secondary"));
        } else {
            root.classList.remove("is-linked");
            copy.append(element("p", "telegram-connect__text", audience));
            actions.append(button("Подключить Telegram", connect));
        }

        if (errorText) {
            const error = element("p", "telegram-connect__error", errorText);
            error.setAttribute("role", "alert");
            copy.append(error);
        }
        root.append(copy, actions);
    }

    function render() {
        document.querySelectorAll("[data-telegram-connect]").forEach(renderInto);
    }

    async function run(task, fallbackMessage) {
        if (busy) return;
        busy = true;
        errorText = "";
        render();
        try {
            await task();
        } catch (error) {
            if (error.status === 401) {
                state = { available: false, linked: false, linkedAt: null };
            } else {
                errorText = error.userMessage || fallbackMessage;
            }
        } finally {
            busy = false;
            render();
        }
    }

    function connect() {
        return run(async () => {
            pendingLink = await request("/link", "POST");
        }, "Не удалось получить ссылку. Попробуйте ещё раз.");
    }

    function disconnect() {
        return run(async () => {
            state = await request("", "DELETE");
            pendingLink = null;
        }, "Не удалось отключить уведомления. Попробуйте ещё раз.");
    }

    function refresh() {
        return run(async () => {
            state = await request("");
            if (state.linked) pendingLink = null;
        }, "Не удалось проверить подключение.");
    }

    // Returning from the Telegram app: show the new state without a reload.
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && pendingLink) refresh();
    });

    window.TelegramConnect = { refresh };
})();
