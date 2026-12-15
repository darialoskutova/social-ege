"use strict";

// "Уведомления на телефоне и компьютере" block for the student cabinet and the
// teacher panel. Browser (Web Push) notifications: no app and no Telegram.
// Renders into every element with [data-push-connect]; stays hidden when the
// backend has push switched off or the user is signed out.
(function pushConnect() {
    const ENDPOINT = "/api/notifications/push";
    const SVG_NS = "http://www.w3.org/2000/svg";
    const BELL_PATH = "M12 2.5a1.5 1.5 0 0 0-1.5 1.5v.6A6.5 6.5 0 0 0 5.5 11v3.6l-1.7 2.6A1.2 1.2 0 0 0 4.8 19h14.4a1.2 1.2 0 0 0 1-1.8l-1.7-2.6V11a6.5 6.5 0 0 0-5-6.4V4A1.5 1.5 0 0 0 12 2.5Zm-2.6 17.6a2.7 2.7 0 0 0 5.2 0Z";

    let server = { available: false, publicKey: "", devices: 0 };
    let subscribedHere = false;
    let busy = false;
    let errorText = "";
    let noteText = "";
    let registrationPromise = null;

    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;

    function registration() {
        if (!registrationPromise) {
            registrationPromise = navigator.serviceWorker.register("/sw.js", { scope: "/" })
                .then(() => navigator.serviceWorker.ready);
        }
        return registrationPromise;
    }

    async function request(path, method = "GET", body) {
        const response = await fetch(`${ENDPOINT}${path}`, {
            method,
            credentials: "same-origin",
            headers: body
                ? { accept: "application/json", "content-type": "application/json" }
                : { accept: "application/json" },
            body: body ? JSON.stringify(body) : undefined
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

    function keyBytes(base64url) {
        const base64 = `${base64url}${"=".repeat((4 - (base64url.length % 4)) % 4)}`
            .replace(/-/g, "+").replace(/_/g, "/");
        return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function bellIcon(className) {
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("class", className);
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("fill", "currentColor");
        path.setAttribute("d", BELL_PATH);
        svg.append(path);
        return svg;
    }

    function button(label, onClick, variant = "primary", withIcon = false) {
        const node = element("button", `telegram-connect__button telegram-connect__button--${variant}`);
        node.type = "button";
        node.disabled = busy;
        if (withIcon) node.append(bellIcon("telegram-connect__button-icon"));
        node.append(document.createTextNode(label));
        node.addEventListener("click", onClick);
        return node;
    }

    function list(className, items) {
        const node = element(className === "chips" ? "ul" : "ol", `telegram-connect__${className}`);
        items.forEach((item) => node.append(element("li", className === "chips" ? "telegram-connect__chip" : "", item)));
        return node;
    }

    function devicesText(count) {
        const mod10 = count % 10;
        const mod100 = count % 100;
        const word = mod10 === 1 && mod100 !== 11 ? "устройстве" : "устройствах";
        return `Включены на ${count} ${word}.`;
    }

    function renderInto(root) {
        root.replaceChildren();
        root.hidden = !server.available;
        if (!server.available) return;

        const teacher = root.dataset.pushConnect === "teacher";
        const icon = element("div", "telegram-connect__icon push-connect__icon");
        icon.append(bellIcon("push-connect__bell"));
        const copy = element("div", "telegram-connect__copy");
        const actions = element("div", "telegram-connect__actions");
        const permission = supported ? Notification.permission : "default";
        root.classList.add("push-connect");
        root.classList.toggle("is-linked", subscribedHere);
        copy.append(element("p", "telegram-connect__eyebrow", "Уведомления"));

        if (subscribedHere) {
            copy.append(
                element("h2", "telegram-connect__title", "Уведомления включены"),
                element("p", "telegram-connect__status", "✓ На этом устройстве"),
                element("p", "telegram-connect__text", teacher
                    ? "О новых работах и сообщениях учеников вы узнаете сразу, даже когда сайт закрыт."
                    : "Напоминания о дедлайнах, результаты проверки и ответы преподавателя придут сразу, даже когда сайт закрыт.")
            );
            if (server.devices > 1) copy.append(element("p", "telegram-connect__hint", devicesText(server.devices)));
            actions.append(button("Прислать пробное", sendTest, "secondary"), button("Отключить", disable, "secondary"));
        } else if (isIos && !standalone) {
            copy.append(
                element("h2", "telegram-connect__title", "Уведомления на iPhone"),
                element("p", "telegram-connect__text",
                    "На iPhone уведомления работают, когда сайт добавлен на экран «Домой». Это займёт минуту:"),
                list("steps", [
                    "Откройте этот сайт в Safari.",
                    "Нажмите «Поделиться» (квадрат со стрелкой вверх).",
                    "Выберите «На экран „Домой“» и нажмите «Добавить».",
                    "Откройте сайт с новой иконки на экране и включите уведомления здесь же."
                ])
            );
        } else if (!supported) {
            copy.append(
                element("h2", "telegram-connect__title", "Уведомления"),
                element("p", "telegram-connect__text",
                    "Этот браузер не умеет присылать уведомления. Откройте кабинет в Chrome, Яндекс Браузере, Edge, Firefox или Safari.")
            );
        } else if (permission === "denied") {
            copy.append(
                element("h2", "telegram-connect__title", "Уведомления запрещены в браузере"),
                element("p", "telegram-connect__text",
                    "Раньше вы нажали «Запретить», поэтому браузер больше не спрашивает. Чтобы включить:"),
                list("steps", [
                    "Нажмите на значок слева от адреса сайта (замок или настройки).",
                    "Найдите «Уведомления» и выберите «Разрешить».",
                    "Обновите страницу и нажмите «Включить уведомления»."
                ])
            );
            actions.append(button("Проверить снова", refresh, "secondary"));
        } else {
            copy.append(
                element("h2", "telegram-connect__title", "Уведомления на телефоне и компьютере"),
                element("p", "telegram-connect__text", teacher
                    ? "Узнавайте о новых работах и сообщениях учеников сразу — без приложений и Telegram."
                    : "Узнавайте о дедлайнах и проверке работ сразу — без приложений и Telegram. Браузер спросит разрешение — нажмите «Разрешить»."),
                list("chips", teacher
                    ? ["Новые работы", "Сообщения учеников"]
                    : ["Напоминания о дедлайнах", "Проверка работ", "Ответы преподавателя"])
            );
            if (server.devices > 0) copy.append(element("p", "telegram-connect__hint", `${devicesText(server.devices)} Здесь — ещё нет.`));
            actions.append(button("Включить уведомления", enable, "primary", true));
        }

        if (noteText) {
            const note = element("p", "telegram-connect__hint push-connect__note", noteText);
            note.setAttribute("role", "status");
            copy.append(note);
        }
        if (errorText) {
            const error = element("p", "telegram-connect__error", errorText);
            error.setAttribute("role", "alert");
            copy.append(error);
        }
        root.append(icon, copy);
        if (actions.childElementCount) root.append(actions);
    }

    function render() {
        document.querySelectorAll("[data-push-connect]").forEach(renderInto);
    }

    async function run(task, fallbackMessage) {
        if (busy) return;
        busy = true;
        errorText = "";
        noteText = "";
        render();
        try {
            await task();
        } catch (error) {
            if (error.status === 401) {
                server = { available: false, publicKey: "", devices: 0 };
            } else {
                errorText = error.userMessage || fallbackMessage;
            }
        } finally {
            busy = false;
            render();
        }
    }

    async function currentSubscription() {
        if (!supported) return null;
        const reg = await registration();
        return reg.pushManager.getSubscription();
    }

    async function loadState() {
        server = await request("");
        subscribedHere = false;
        if (!server.available || !supported || Notification.permission !== "granted") return;
        const subscription = await currentSubscription();
        if (!subscription) return;
        const status = await request("/status", "POST", { endpoint: subscription.endpoint });
        subscribedHere = Boolean(status.subscribed);
    }

    function refresh() {
        return run(loadState, "Не удалось проверить уведомления. Обновите страницу.");
    }

    function enable() {
        // The permission prompt must start straight from the click (Safari).
        const permissionPromise = Notification.requestPermission();
        return run(async () => {
            const permission = await permissionPromise;
            if (permission !== "granted") {
                if (permission === "default") errorText = "Чтобы включить уведомления, нажмите «Разрешить» в окне браузера.";
                return;
            }
            const reg = await registration();
            const applicationServerKey = keyBytes(server.publicKey);
            let subscription = await reg.pushManager.getSubscription();
            if (subscription) {
                const existingKey = subscription.options?.applicationServerKey;
                const sameKey = existingKey
                    && new Uint8Array(existingKey).every((byte, index) => byte === applicationServerKey[index]);
                if (!sameKey) {
                    await subscription.unsubscribe();
                    subscription = null;
                }
            }
            if (!subscription) {
                subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
            }
            await request("/subscription", "POST", subscription.toJSON());
            subscribedHere = true;
            server.devices = Math.max(server.devices, 1);
            try {
                await request("/test", "POST");
                noteText = "Готово! Мы прислали пробное уведомление.";
            } catch {
                noteText = "Уведомления включены.";
            }
            server = { ...server, ...(await request("")) };
        }, "Не удалось включить уведомления. Попробуйте ещё раз.");
    }

    function sendTest() {
        return run(async () => {
            await request("/test", "POST");
            noteText = "Отправили пробное уведомление — оно появится через пару секунд.";
        }, "Не удалось отправить пробное уведомление.");
    }

    function disable() {
        return run(async () => {
            const subscription = await currentSubscription();
            if (subscription) {
                await request("/subscription", "DELETE", { endpoint: subscription.endpoint });
                await subscription.unsubscribe().catch(() => undefined);
            }
            subscribedHere = false;
            server = { ...server, ...(await request("")) };
            noteText = "Уведомления на этом устройстве отключены.";
        }, "Не удалось отключить уведомления. Попробуйте ещё раз.");
    }

    // Register early: an installed app (Add to Home Screen) needs the worker,
    // and the push handler is then ready before the first notification.
    if (supported) registration().catch(() => undefined);

    window.PushConnect = { refresh };
})();
