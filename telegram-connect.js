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

    const SVG_NS = "http://www.w3.org/2000/svg";
    const PLANE_PATH = "M100.04 144.41l48.36 35.729c5.519 3.045 9.501 1.468 10.876-5.123l19.685-92.763c2.015-8.08-3.08-11.746-8.36-9.349l-115.59 44.571c-7.89 3.165-7.843 7.567-1.438 9.528l29.663 9.259 68.673-43.325c3.242-1.966 6.218-.91 3.776 1.258";
    let gradientCount = 0;

    function svgNode(tag, attributes) {
        const node = document.createElementNS(SVG_NS, tag);
        Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
        return node;
    }

    // Round Telegram logo.
    function telegramLogo() {
        const id = `telegram-connect-gradient-${++gradientCount}`;
        const svg = svgNode("svg", { viewBox: "0 0 240 240", class: "telegram-connect__logo", "aria-hidden": "true", focusable: "false" });
        const gradient = svgNode("linearGradient", { id, x1: ".667", x2: ".417", y1: ".167", y2: ".75" });
        gradient.append(svgNode("stop", { offset: "0", "stop-color": "#37aee2" }), svgNode("stop", { offset: "1", "stop-color": "#1e96c8" }));
        const defs = svgNode("defs", {});
        defs.append(gradient);
        svg.append(
            defs,
            svgNode("circle", { cx: "120", cy: "120", r: "120", fill: `url(#${id})` }),
            svgNode("path", { fill: "#c8daea", d: "M98 175c-3.888 0-3.227-1.468-4.568-5.17L82 132.207 170 80" }),
            svgNode("path", { fill: "#a9c9dd", d: "M98 175c3 0 4.325-1.372 6-3l16-15.558-19.958-12.035" }),
            svgNode("path", { fill: "#fff", d: PLANE_PATH })
        );
        return svg;
    }

    // Small paper plane for buttons, drawn in the button's text colour.
    function planeIcon() {
        const svg = svgNode("svg", { viewBox: "44 62 140 124", class: "telegram-connect__button-icon", "aria-hidden": "true", focusable: "false" });
        svg.append(svgNode("path", { fill: "currentColor", d: PLANE_PATH }));
        return svg;
    }

    function chips(items) {
        const list = element("ul", "telegram-connect__chips");
        items.forEach((item) => list.append(element("li", "telegram-connect__chip", item)));
        return list;
    }

    function steps(items) {
        const list = element("ol", "telegram-connect__steps");
        items.forEach((item) => list.append(element("li", "", item)));
        return list;
    }

    function renderInto(root) {
        root.replaceChildren();
        root.hidden = !state.available;
        if (!state.available) return;

        const teacher = root.dataset.telegramConnect === "teacher";
        const icon = element("div", "telegram-connect__icon");
        icon.append(telegramLogo());
        const copy = element("div", "telegram-connect__copy");
        const actions = element("div", "telegram-connect__actions");
        root.classList.toggle("is-linked", Boolean(state.linked));
        root.classList.toggle("is-pending", Boolean(!state.linked && pendingLink));

        if (state.linked) {
            copy.append(
                element("p", "telegram-connect__eyebrow", "Telegram-бот"),
                element("h2", "telegram-connect__title", "Уведомления подключены"),
                element("p", "telegram-connect__status",
                    `✓ Работает${state.linkedAt ? ` с ${formatDate(state.linkedAt)}` : ""}`),
                element("p", "telegram-connect__text", teacher
                    ? "Новые работы и сообщения учеников приходят вам в Telegram."
                    : "Результаты проверки, ответы преподавателя и напоминания о дедлайнах приходят в Telegram.")
            );
            actions.append(button("Отключить", disconnect, "secondary"));
        } else if (pendingLink) {
            copy.append(
                element("p", "telegram-connect__eyebrow", "Telegram-бот"),
                element("h2", "telegram-connect__title", "Осталось подтвердить"),
                steps([
                    "Нажмите «Открыть Telegram».",
                    "В чате с ботом нажмите «Запустить» (Start).",
                    "Вернитесь сюда — статус обновится сам."
                ]),
                element("p", "telegram-connect__hint",
                    `Ссылка действует до ${formatDate(pendingLink.expiresAt, true)}.`)
            );
            const link = element("a", "telegram-connect__button telegram-connect__button--primary");
            link.append(planeIcon(), document.createTextNode("Открыть Telegram"));
            link.href = pendingLink.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            actions.append(link, button("Проверить подключение", refresh, "secondary"));
        } else {
            copy.append(
                element("p", "telegram-connect__eyebrow", "Telegram-бот"),
                element("h2", "telegram-connect__title", "Уведомления в Telegram"),
                element("p", "telegram-connect__text", teacher
                    ? "Узнавайте о новых работах и сообщениях учеников сразу — без проверки панели."
                    : "Узнавайте о проверке работ и ответах преподавателя сразу — без проверки кабинета."),
                chips(teacher
                    ? ["Новые работы", "Сообщения учеников"]
                    : ["Проверка работ", "Ответы преподавателя", "Напоминания о дедлайнах"])
            );
            const connectButton = button("", connect);
            connectButton.append(planeIcon(), document.createTextNode("Подключить Telegram"));
            actions.append(connectButton);
        }

        if (errorText) {
            const error = element("p", "telegram-connect__error", errorText);
            error.setAttribute("role", "alert");
            copy.append(error);
        }
        root.append(icon, copy, actions);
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
