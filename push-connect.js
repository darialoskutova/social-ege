"use strict";

// Compact "Уведомления" block for the student cabinet. Browser (Web Push) notifications: no app and no Telegram.
// Renders into every element with [data-push-connect]; stays hidden when the
// backend has push switched off or the user is signed out.
(function pushConnect() {
    const ENDPOINT = "/api/notifications/push";
    const SVG_NS = "http://www.w3.org/2000/svg";
    const BELL_PATH = "M12 2.5a1.5 1.5 0 0 0-1.5 1.5v.6A6.5 6.5 0 0 0 5.5 11v3.6l-1.7 2.6A1.2 1.2 0 0 0 4.8 19h14.4a1.2 1.2 0 0 0 1-1.8l-1.7-2.6V11a6.5 6.5 0 0 0-5-6.4V4A1.5 1.5 0 0 0 12 2.5Zm-2.6 17.6a2.7 2.7 0 0 0 5.2 0Z";

    const SENT_NOTE = "Отправили пробное уведомление. Если его не видно, проверьте режим «Не беспокоить» и разрешены ли уведомления браузеру в настройках устройства.";

    let server = { available: false, publicKey: "", devices: 0 };
    let subscribedHere = false;
    // This browser already has a subscription, but for another account.
    let otherAccount = false;
    let busy = false;
    let errorText = "";
    let noteText = "";
    let registrationPromise = null;
    let helpOpen = false;

    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;

    function withTimeout(promise, name, ms = 15000) {
        let timer;
        const timeout = new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error(name), { name })), ms);
        });
        return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    }

    // Marks which browser step failed, so the message can name the reason.
    function step(name, promise) {
        return promise.catch((error) => {
            error.step = name;
            throw error;
        });
    }

    function registration() {
        if (!registrationPromise) {
            registrationPromise = step("worker", withTimeout(
                navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready),
                "WorkerTimeout"
            ));
            // A failed attempt must not block the next click.
            registrationPromise.catch(() => { registrationPromise = null; });
        }
        return registrationPromise;
    }

    function browserErrorText(error, fallback) {
        if (error.userMessage) return error.userMessage;
        const code = error.step ? ` (код: ${error.step}/${error.name})` : "";
        if (error.step === "worker") {
            return `Браузер не дал включить уведомления. Откройте сайт в обычном окне Safari, Chrome или Яндекс Браузера, не в приватном режиме.${code}`;
        }
        if (error.step === "subscribe") {
            return `Браузер не смог подключиться к своей службе уведомлений. Выключите VPN, проверьте, что окно не приватное, и попробуйте ещё раз.${code}`;
        }
        return fallback;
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

    // Longer instructions stay folded, so the block keeps its small size.
    function instructions(label, items) {
        const details = element("details", "push-connect__help");
        const list = element("ol", "push-connect__steps");
        items.forEach((item) => list.append(element("li", "", item)));
        details.append(element("summary", "", label), list);
        details.open = helpOpen;
        details.addEventListener("toggle", () => { helpOpen = details.open; });
        return details;
    }

    function renderInto(root) {
        root.replaceChildren();
        root.hidden = !server.available;
        if (!server.available) return;

        const icon = element("div", "telegram-connect__icon push-connect__icon");
        icon.append(bellIcon("push-connect__bell"));
        const copy = element("div", "telegram-connect__copy");
        const actions = element("div", "telegram-connect__actions");
        const permission = supported ? Notification.permission : "default";
        const say = (title, text) => copy.append(
            element("h2", "telegram-connect__title", title),
            element("p", "telegram-connect__text", text)
        );
        root.classList.add("push-connect");
        root.classList.toggle("is-linked", subscribedHere);

        if (subscribedHere) {
            say("Уведомления включены", "Напомним о дедлайне накануне в 18:00 и сообщим о проверке второй части.");
            actions.append(button("Проверить", sendTest, "secondary"), button("Отключить", disable, "secondary"));
        } else if (isIos && !standalone) {
            say("Уведомления на iPhone", "Работают, если добавить сайт на экран «Домой».");
            copy.append(instructions("Как включить", [
                "Откройте этот сайт в Safari.",
                "Нажмите «Поделиться» (квадрат со стрелкой вверх).",
                "Выберите «На экран „Домой“» и нажмите «Добавить».",
                "Откройте сайт с новой иконки, войдите и включите уведомления здесь же."
            ]));
        } else if (!supported) {
            say("Уведомления", "Этот браузер их не поддерживает. Откройте кабинет в Chrome, Яндекс Браузере или Safari, в обычном окне.");
        } else if (permission === "denied") {
            say("Уведомления запрещены в браузере", "В приватном окне (инкогнито) они не работают: откройте обычное.");
            copy.append(instructions("Окно обычное — как разрешить", [
                "Safari на Mac: меню Safari → «Настройки» → «Веб-сайты» → «Уведомления» → daria-ege.ru → «Разрешить».",
                "Chrome и Яндекс Браузер: значок слева от адреса сайта → «Уведомления» → «Разрешить».",
                "Обновите страницу и нажмите «Включить»."
            ]));
            actions.append(button("Проверить снова", refresh, "secondary"));
        } else {
            say("Уведомления о дедлайнах", otherAccount
                ? "На этом устройстве они включены для другого аккаунта. Нажмите «Включить», чтобы получать их для этого."
                : "Напомним о тесте и второй части накануне в 18:00 и сообщим о проверке.");
            actions.append(button("Включить", enable, "primary", true));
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
                errorText = browserErrorText(error, fallbackMessage);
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
        otherAccount = false;
        if (!server.available || !supported || Notification.permission !== "granted") return;
        const subscription = await currentSubscription();
        if (!subscription) return;
        const status = await request("/status", "POST", { endpoint: subscription.endpoint });
        subscribedHere = Boolean(status.subscribed);
        otherAccount = !subscribedHere;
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
                subscription = await step("subscribe", withTimeout(
                    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }), "SubscribeTimeout", 30000
                ));
            }
            await request("/subscription", "POST", subscription.toJSON());
            subscribedHere = true;
            otherAccount = false;
            server.devices = Math.max(server.devices, 1);
            try {
                await request("/test", "POST");
                noteText = SENT_NOTE;
            } catch {
                noteText = "Уведомления включены, но пробное отправить не удалось. Нажмите «Проверить».";
            }
            server = { ...server, ...(await request("")) };
        }, "Не удалось включить уведомления. Попробуйте ещё раз.");
    }

    function sendTest() {
        return run(async () => {
            await request("/test", "POST");
            noteText = SENT_NOTE;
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
