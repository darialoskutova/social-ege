(() => {
  "use strict";

  const { conditionMarkup, escapeHtml, matchTable, paragraphs, plural, points, rich } = window.ExamRender;
  const $ = (selector) => document.querySelector(selector);
  const main = $("[data-main]");
  const params = new URLSearchParams(location.search);
  const variantId = params.get("variant") || "";
  const shownAttempt = params.get("attempt");

  const MATCHING = new Set([3, 6, 13, 15]);
  const LETTERS = "АБВГД";
  const TEXT_LIMIT = 10000;
  const SAVE_DELAY = 1500;
  const NOTICES = [
    { minutes: 5, text: "Осталось меньше 5 минут. Допишите мысль: ответы отправятся сами, когда время выйдет." },
    { minutes: 30, text: "Осталось меньше 30 минут. Проверьте, что ни одно задание не пропущено." },
  ];

  let state = null;
  let answers = {};
  let pending = {};
  let anchor = { server: 0, mono: 0 };
  let part = 1;
  let saving = null;
  let saveTimer = 0;
  let ending = false;
  let noticeClosed = Infinity;
  let shownClock = "";

  const storageKey = () => `exam:${state.attempt.id}`;
  const active = () => state?.attempt?.status === "active" && Boolean(state.content);
  const now = () => anchor.server + Math.max(0, performance.now() - anchor.mono);
  const timeLeft = () => Math.max(0, new Date(state.attempt.deadlineAt) - now());

  class ApiError extends Error {
    constructor(message, code, status) { super(message); this.code = code; this.status = status; }
  }

  async function api(path, method = "GET", body, options = {}) {
    let response;
    try {
      response = await fetch(`/api/exams${path}`, {
        method, credentials: "same-origin", cache: "no-store", ...options,
        headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError("Нет связи с сервером. Проверьте интернет.", "offline", 0);
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(data?.error?.message || "Сервер не ответил. Попробуйте ещё раз.", data?.error?.code || "", response.status);
    return data;
  }

  function setClockAnchor(serverNow) {
    anchor = { server: new Date(serverNow).getTime(), mono: performance.now() };
  }

  function showError(message) {
    $("[data-error]").hidden = !message;
    $("[data-error-text]").textContent = message || "";
  }

  function readBackup() {
    try { return JSON.parse(localStorage.getItem(storageKey())) || {}; } catch { return {}; }
  }

  // Unsent changes live on the device until the server confirms them.
  function writeBackup() {
    try {
      if (Object.keys(pending).length) localStorage.setItem(storageKey(), JSON.stringify(pending));
      else localStorage.removeItem(storageKey());
    } catch { /* Private mode: the server copy is still kept. */ }
  }

  function apply(next) {
    state = next;
    setClockAnchor(next.serverNow);
    document.title = next.variant.title;
    if (active()) {
      pending = readBackup();
      answers = { ...next.answers, ...pending };
      if (Object.keys(pending).length) queueSave(0);
    }
    render();
  }

  async function load() {
    showError("");
    if (!/^[a-z0-9-]{3,60}$/.test(variantId)) {
      main.innerHTML = messageMarkup("Пробник не найден", "Откройте его ещё раз из списка пробников.", "Все пробники", "/index.html#cabinet/practice/mocks");
      return;
    }
    try {
      apply(await api(`/${variantId}${shownAttempt && /^\d+$/.test(shownAttempt) ? `?attempt=${shownAttempt}` : ""}`));
    } catch (error) {
      if (error.status === 401) {
        main.innerHTML = messageMarkup("Сначала войдите в кабинет", "Пробник откроется после входа. Если он уже начат, ответы и время сохранены.", "Войти", "/index.html#cabinet/practice/mocks");
      } else if (error.status === 404) {
        main.innerHTML = messageMarkup("Пробник не найден", "Возможно, преподаватель его закрыл.", "Все пробники", "/index.html#cabinet/practice/mocks");
      } else {
        showError(error.message);
      }
    }
  }

  const messageMarkup = (title, text, action, href) => `<section class="panel message"><h1>${title}</h1><p>${text}</p><a class="button" href="${href}">${action}</a></section>`;

  // ---- Start ----

  function durationText(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return [hours ? `${hours} ${plural(hours, "час", "часа", "часов")}` : "", rest ? `${rest} ${plural(rest, "минута", "минуты", "минут")}` : ""].filter(Boolean).join(" ");
  }

  function renderStart() {
    const { variant } = state;
    main.innerHTML = `<section class="hero"><div class="hero-copy">
        <h1>${escapeHtml(variant.title)}</h1>
        <p>Как на настоящем экзамене: ${durationText(variant.durationMinutes)}, ${variant.taskCount} заданий, до ${variant.maxScore} первичных баллов.</p>
      </div><span class="hero-photo"><img src="/cleverdog.jpg" alt="" width="260" height="193"></span></section>
      <section class="panel start">
        <h2>Перед началом</h2>
        <ul class="rules">
          <li>Отсчёт пойдёт сразу после старта. Остановить его нельзя, даже если закрыть страницу.</li>
          <li>Ответы сохраняются сами. Можно обновить страницу или продолжить на другом устройстве.</li>
          <li>Первая часть проверится сразу. Вторую напечатайте в полях под заданиями, её проверит преподаватель.</li>
          <li>Попытка одна. Когда время выйдет, работа отправится сама.</li>
        </ul>
        ${state.canStart ? `<label class="agree"><input type="checkbox" data-agree><span>У меня есть ${durationText(variant.durationMinutes)}, никто не отвлекает</span></label>
        <button class="button is-big" type="button" data-start disabled>Начать пробник</button>` : "<p>Этот пробник сейчас закрыт.</p>"}
      </section>`;
  }

  // ---- Exam ----

  function isAnswered(task) {
    const value = answers[task] || "";
    if (MATCHING.has(task)) return /^[1-6]{5}$/.test(value);
    if (task === 1) return value.length === 2;
    return Boolean(value.trim());
  }

  function optionsMarkup(task) {
    const chosen = answers[task.n] || "";
    return `<div class="options" role="group" aria-label="Варианты ответа, задание ${task.n}">${task.options.map((option, index) => {
      const digit = String(index + 1);
      return `<button class="option" type="button" data-option="${task.n}:${digit}" aria-pressed="${chosen.includes(digit)}"><span class="digit">${digit}</span><span>${rich(option)}</span></button>`;
    }).join("")}</div>`;
  }

  function matchMarkup(task) {
    const chosen = answers[task.n] || "";
    return matchTable(task, (row) => `<div class="match-keys" role="group" aria-label="Ответ для буквы ${LETTERS[row]}">${task.right.map((_, index) => `<button class="digit" type="button" data-match="${task.n}:${row}:${index + 1}" aria-pressed="${chosen[row] === String(index + 1)}">${index + 1}</button>`).join("")}</div>`);
  }

  function cellsMarkup(task) {
    const value = answers[task.n] || "";
    const count = task.kind === "match" ? task.left.length : task.kind === "pair" ? 2 : task.options.length;
    return `<div class="cells" data-cells="${task.n}" aria-live="polite"><span>Ответ</span>${Array.from({ length: count }, (_, index) => {
      const digit = value[index] && value[index] !== "0" ? value[index] : "";
      return `<i${digit ? ' class="is-filled"' : ""}>${digit || (task.kind === "match" ? `<small>${LETTERS[index]}</small>` : "")}</i>`;
    }).join("")}</div>`;
  }

  function taskMarkup(task) {
    const written = task.kind === "text";
    return `<article class="panel task${written ? " is-written" : ""}" id="task-${task.n}" data-task="${task.n}" aria-labelledby="task-title-${task.n}">
      <div class="task-head"><h2 class="key is-main" id="task-title-${task.n}"><span class="visually-hidden">Задание </span>${task.n}</h2><span>${written ? "до " : ""}${written ? `${task.max} ${plural(task.max, "балла", "баллов", "баллов")}` : points(task.max)}</span></div>
      <div class="task-text">${conditionMarkup(task)}</div>
      ${task.kind === "match" ? matchMarkup(task) : written ? "" : optionsMarkup(task)}
      ${written ? `<label class="written"><span>Ваш ответ</span><textarea data-text="${task.n}" maxlength="${TEXT_LIMIT}" rows="6" autocomplete="off" spellcheck="false">${escapeHtml(answers[task.n] || "")}</textarea></label><p class="text-count" data-count="${task.n}"></p>` : cellsMarkup(task)}
    </article>`;
  }

  function navigatorMarkup() {
    const tiles = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index)
      .map((task) => `<button class="key" type="button" data-go="${task}">${task}</button>`).join("");
    return `<aside class="panel navigator" aria-label="Задания"><div class="navigator-inner">
      <h2 data-done-count></h2>
      <p>Часть 1</p><div class="tiles">${tiles(1, 16)}</div>
      <p>Часть 2</p><div class="tiles">${tiles(17, 25)}</div>
    </div></aside>`;
  }

  function renderExam() {
    const { content } = state;
    const tasks = content.tasks;
    const lead = tasks.find((task) => task.lead)?.lead;
    const source = `<section class="panel source" aria-labelledby="source-title"><h2 id="source-title">Текст к заданиям 17–20</h2><button class="source-toggle" type="button" data-toggle-source aria-expanded="false">Открыть</button><div class="source-text" tabindex="0">${paragraphs(content.text.paras)}${content.text.source ? `<p class="source-author">${rich(content.text.source)}</p>` : ""}</div></section>`;
    main.innerHTML = `<div class="exam">${navigatorMarkup()}<div class="tasks" id="tasks" role="tabpanel" aria-labelledby="tab-1">
      <div data-part-body="1">${tasks.slice(0, 16).map(taskMarkup).join("")}<div class="part-end"><button class="button" type="button" data-part="2">Перейти к части 2</button></div></div>
      <div data-part-body="2" hidden><div class="with-source">${source}<div class="with-source-tasks">${tasks.slice(16, 20).map(taskMarkup).join("")}</div></div>
        ${tasks.slice(20, 23).map(taskMarkup).join("")}${lead ? `<p class="lead">${rich(lead)} Выполните задания 24 и 25.</p>` : ""}${tasks.slice(23).map(taskMarkup).join("")}
        <div class="part-end"><button class="button" type="button" data-ask-finish>Завершить пробник</button><button class="button is-light" type="button" data-part="1">Вернуться к части 1</button></div></div>
    </div></div>`;
    main.querySelectorAll("[data-text]").forEach(fitText);
    selectPart(part, false);
    updateNavigator();
  }

  function fitText(area) {
    if (!area.offsetParent) return;
    const top = scrollY;
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight + 2}px`;
    scrollTo({ top, behavior: "instant" });
    const left = TEXT_LIMIT - area.value.length;
    const count = main.querySelector(`[data-count="${area.dataset.text}"]`);
    count.textContent = left <= 1000 ? `Осталось ${left} ${plural(left, "знак", "знака", "знаков")}` : "";
  }

  function selectPart(next, scroll = true) {
    part = next;
    try { sessionStorage.setItem(`${storageKey()}:part`, String(part)); } catch { /* Not needed to work. */ }
    main.querySelectorAll("[data-part-body]").forEach((item) => { item.hidden = Number(item.dataset.partBody) !== part; });
    document.querySelectorAll('[role="tab"][data-part]').forEach((tab) => {
      const on = Number(tab.dataset.part) === part;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
    });
    $("#tasks").setAttribute("aria-labelledby", `tab-${part}`);
    main.querySelectorAll("[data-text]").forEach(fitText);
    if (scroll) scrollTo({ top: 0, behavior: "instant" });
  }

  function goTo(task) {
    selectPart(task > 16 ? 2 : 1, false);
    const target = $(`#task-${task}`);
    target.scrollIntoView({ block: "start", behavior: "instant" });
    const field = target.querySelector("textarea, button");
    field?.focus({ preventScroll: true });
  }

  function updateNavigator() {
    let done = 0;
    main.querySelectorAll("[data-go]").forEach((tile) => {
      const task = Number(tile.dataset.go);
      const answered = isAnswered(task);
      done += answered ? 1 : 0;
      tile.classList.toggle("is-main", answered);
      tile.setAttribute("aria-label", `Задание ${task}, ${answered ? "ответ есть" : "нет ответа"}`);
    });
    main.querySelector("[data-done-count]").textContent = `Готово ${done} из 25`;
  }

  function setAnswer(task, value) {
    answers[task] = value;
    pending[task] = value;
    writeBackup();
    queueSave();
    updateNavigator();
  }

  function redrawTask(number) {
    const task = state.content.tasks[number - 1];
    const box = $(`#task-${number}`);
    const value = answers[number] || "";
    box.querySelectorAll("[data-option]").forEach((button) => {
      const digit = button.dataset.option.split(":")[1];
      button.setAttribute("aria-pressed", String(value.includes(digit)));
      button.disabled = task.kind === "pair" && value.length === 2 && !value.includes(digit);
    });
    box.querySelectorAll("[data-match]").forEach((button) => {
      const [, row, digit] = button.dataset.match.split(":");
      button.setAttribute("aria-pressed", String(value[row] === digit));
    });
    box.querySelector("[data-cells]").outerHTML = cellsMarkup(task);
  }

  function toggleOption(task, digit) {
    const value = answers[task] || "";
    const next = value.includes(digit) ? value.replace(digit, "") : [...value, digit].sort().join("");
    setAnswer(task, next);
    redrawTask(task);
  }

  function toggleMatch(task, row, digit) {
    const cells = (answers[task] || "").padEnd(5, "0").split("");
    cells[row] = cells[row] === digit ? "0" : digit;
    const value = cells.join("");
    setAnswer(task, value === "00000" ? "" : value);
    redrawTask(task);
  }

  // ---- Saving ----

  function showSaveState(text, warning = false) {
    const target = $("[data-save-state]");
    if (target.textContent !== text) target.textContent = text;
    target.classList.toggle("is-warning", warning);
  }

  function queueSave(delay = SAVE_DELAY) {
    showSaveState("Сохраняем…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, delay);
  }

  async function save() {
    if (saving || ending || !active()) return;
    const sent = { ...pending };
    saving = api(`/attempts/${state.attempt.id}/answers`, "PATCH", { answers: sent });
    let failed = false;
    try {
      const reply = await saving;
      setClockAnchor(reply.serverNow);
      for (const [task, value] of Object.entries(sent)) if (pending[task] === value) delete pending[task];
      writeBackup();
      showSaveState(Object.keys(pending).length ? "Сохраняем…" : "Ответы сохранены");
    } catch (error) {
      if (error.code === "exam_finished") {
        saving = null;
        await load();
        return;
      }
      failed = true;
      showSaveState(error.status === 401 ? "Вы вышли из кабинета. Войдите в соседней вкладке" : "Нет связи. Ответы сохранены на этом устройстве", true);
    } finally {
      saving = null;
    }
    if (failed || Object.keys(pending).length) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, failed ? 5000 : SAVE_DELAY);
    }
  }

  async function finish() {
    if (ending) return;
    ending = true;
    clearTimeout(saveTimer);
    $("[data-finish-dialog]").close();
    main.inert = true;
    try {
      await saving?.catch(() => {});
      const next = await api(`/attempts/${state.attempt.id}/finish`, "POST", { answers: pending });
      try {
        localStorage.removeItem(storageKey());
        sessionStorage.removeItem(`${storageKey()}:part`);
      } catch { /* Nothing to clean. */ }
      pending = {};
      showError("");
      ending = false;
      main.inert = false;
      apply(next);
      scrollTo({ top: 0, behavior: "instant" });
    } catch (error) {
      ending = false;
      main.inert = timeLeft() <= 0;
      showError(`${error.message} Ответы сохранены на этом устройстве, пробуем отправить ещё раз.`);
      setTimeout(() => { if (active() && timeLeft() <= 0) finish(); }, 4000);
    }
  }

  function askFinish() {
    const missing = Array.from({ length: 25 }, (_, index) => index + 1).filter((task) => !isAnswered(task));
    $("[data-finish-summary]").innerHTML = missing.length
      ? `<p>Без полного ответа ${missing.length} ${plural(missing.length, "задание", "задания", "заданий")}:</p><div class="tiles">${missing.map((task) => `<button class="key" type="button" data-go="${task}" aria-label="Перейти к заданию ${task}">${task}</button>`).join("")}</div>`
      : "<p>Ответы есть во всех 25 заданиях.</p>";
    $("[data-finish-dialog]").showModal();
  }

  // ---- Time ----

  function tick() {
    if (!active()) return;
    const left = timeLeft();
    const seconds = Math.ceil(left / 1000);
    const parts = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
    const value = `${parts[0]}:${String(parts[1]).padStart(2, "0")}:${String(parts[2]).padStart(2, "0")}`;
    if (value !== shownClock) {
      shownClock = value;
      $("[data-clock]").innerHTML = [...value].map((char) => (char === ":" ? "<b>:</b>" : `<span class="key">${char}</span>`)).join("");
      const minutes = Math.ceil(seconds / 60);
      const spoken = `${minutes} ${plural(minutes, "минута", "минуты", "минут")}`;
      if ($("[data-clock-spoken]").textContent !== spoken) $("[data-clock-spoken]").textContent = spoken;
      $("[data-track]").style.width = `${Math.min(100, (left / (state.variant.durationMinutes * 60000)) * 100)}%`;
      $("[data-exam-bar]").classList.toggle("is-urgent", seconds <= 300);
      const notice = NOTICES.find((item) => seconds <= item.minutes * 60 && item.minutes < noticeClosed);
      $("[data-notice]").hidden = !notice || !seconds;
      if (notice && $("[data-notice-text]").textContent !== notice.text) $("[data-notice-text]").textContent = notice.text;
      $("[data-notice]").dataset.minutes = notice?.minutes || "";
    }
    if (!left && !ending && $("[data-error]").hidden) finish();
  }

  // ---- Result ----

  const choiceText = (value) => [...(value || "")].map((digit) => (digit === "0" ? "–" : digit)).join("");

  function resultTask(task, item) {
    const full = item.points === item.max;
    const badge = item.points === null ? "ждёт проверки" : `${item.points} из ${item.max}`;
    const tone = item.points === null ? "" : full ? " is-good" : item.points ? " is-part" : " is-bad";
    const written = task.kind === "text";
    const options = written ? "" : task.kind === "match"
      ? matchTable(task, (row) => `<i title="Верный ответ">${item.right[row]}</i>`)
      : `<ol class="plain-list">${task.options.map((text, index) => `<li${item.right.includes(String(index + 1)) ? ' class="is-right"' : ""}><b>${index + 1}</b> ${rich(text)}</li>`).join("")}</ol>`;
    const answer = written
      ? `<div class="own-text"><h3>Ваш ответ</h3><p>${item.answer.trim() ? escapeHtml(item.answer) : "Нет ответа"}</p></div>${item.comment ? `<div class="own-text is-comment"><h3>Комментарий преподавателя</h3><p>${escapeHtml(item.comment)}</p></div>` : ""}`
      : `<p class="compare"><span>Ваш ответ <b>${choiceText(item.answer) || "нет"}</b></span><span>Верный ответ <b>${item.right}</b></span></p>`;
    return `<details class="result-task${tone}"><summary><span class="key${full ? " is-main" : ""}">${task.n}</span><span class="result-line">${written ? (item.comment ? "Есть комментарий" : item.answer.trim() ? "Ответ записан" : "Нет ответа") : full ? choiceText(item.answer) : `${choiceText(item.answer) || "нет ответа"}, верно ${item.right}`}</span><span class="result-points">${badge}</span></summary>
      <div class="result-body"><div class="task-text">${conditionMarkup(task)}</div>${options}${answer}</div></details>`;
  }

  function renderResult() {
    const { attempt, result, content, variant, attempts } = state;
    const accepted = attempt.status === "accepted";
    const others = attempts.filter((item) => item.id !== attempt.id && item.status !== "active");
    const byNumber = (items) => items.map((item) => resultTask(content.tasks[item.n - 1], item)).join("");
    main.innerHTML = `<section class="hero is-result"><div>
        <h1>${accepted ? "Пробник проверен" : attempt.finishReason === "time" ? "Время вышло, работа отправлена" : "Готово, работа отправлена"}</h1>
        <p>${accepted ? `${escapeHtml(variant.title)}: ${attempt.totalScore} из ${attempt.totalMax} первичных баллов.` : `${escapeHtml(variant.title)}. Первая часть уже проверена, вторую проверит преподаватель.`}</p>
      </div><dl class="scores">
        <div><dt>Часть 1</dt><dd>${attempt.part1Score}<small> из ${attempt.part1Max}</small></dd></div>
        <div><dt>Часть 2</dt>${accepted ? `<dd>${attempt.part2Score}<small> из ${attempt.part2Max}</small></dd>` : '<dd class="is-waiting">на проверке</dd>'}</div>
      </dl></section>
      ${result.teacherComment ? `<section class="panel teacher-note"><h2>Комментарий к работе</h2><p>${escapeHtml(result.teacherComment)}</p></section>` : ""}
      <section class="panel"><h2>Часть 1</h2><p class="muted">Нажмите на задание, чтобы увидеть условие и верный ответ.</p><div class="result-list">${byNumber(result.part1)}</div></section>
      <section class="panel"><h2>Часть 2</h2><p class="muted">${accepted ? "Баллы и комментарии преподавателя." : "Баллы появятся здесь после проверки."}</p>
        <details class="result-task"><summary><span class="key">¶</span><span class="result-line">Текст к заданиям 17–20</span></summary><div class="result-body task-text">${paragraphs(content.text.paras)}<p class="source-author">${rich(content.text.source)}</p></div></details>
        <div class="result-list">${byNumber(result.part2)}</div></section>
      <div class="part-end">${state.canStart ? '<button class="button" type="button" data-again>Написать ещё раз</button>' : ""}<a class="button is-light" href="/index.html#cabinet/practice/mocks">Все пробники</a>
        ${others.map((item) => `<a class="text-link" href="?variant=${encodeURIComponent(variantId)}&attempt=${item.id}">Попытка ${item.number}</a>`).join("")}</div>`;
  }

  // ---- Page ----

  let again = false;
  function render() {
    const running = active();
    $("[data-exam-bar]").hidden = !running;
    $("[data-site-bar]").hidden = running;
    document.body.classList.toggle("is-exam", running);
    if (!running) $("[data-notice]").hidden = true;
    main.inert = false;
    if (running) {
      try { part = Number(sessionStorage.getItem(`${storageKey()}:part`)) === 2 ? 2 : 1; } catch { part = 1; }
      renderExam();
      if (!Object.keys(pending).length) showSaveState("Ответы сохраняются сами");
      shownClock = "";
      tick();
      const pair = state.content.tasks[0];
      if (pair.kind === "pair") redrawTask(1);
    } else if (state.attempt && state.result && !again) renderResult();
    else renderStart();
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.dataset.option) toggleOption(...target.dataset.option.split(":").map((item, index) => (index ? item : Number(item))));
    else if (target.dataset.match) {
      const [task, row, digit] = target.dataset.match.split(":");
      toggleMatch(Number(task), Number(row), digit);
    } else if (target.dataset.go) {
      $("[data-finish-dialog]").close();
      goTo(Number(target.dataset.go));
    } else if (target.dataset.part) selectPart(Number(target.dataset.part));
    else if ("toggleSource" in target.dataset) {
      const open = target.closest(".source").classList.toggle("is-open");
      target.setAttribute("aria-expanded", String(open));
      target.textContent = open ? "Свернуть" : "Открыть";
    } else if ("askFinish" in target.dataset) askFinish();
    else if ("cancelFinish" in target.dataset) $("[data-finish-dialog]").close();
    else if ("confirmFinish" in target.dataset) finish();
    else if ("retry" in target.dataset) {
      if (active() && timeLeft() <= 0) finish();
      else if (active()) { showError(""); save(); } else load();
    } else if ("closeNotice" in target.dataset) {
      noticeClosed = Number($("[data-notice]").dataset.minutes);
      $("[data-notice]").hidden = true;
    } else if ("again" in target.dataset) { again = true; render(); scrollTo({ top: 0, behavior: "instant" }); }
    else if ("start" in target.dataset) {
      target.disabled = true;
      api(`/${variantId}/start`, "POST", {}).then((next) => {
        again = false;
        showError("");
        history.replaceState(null, "", `?variant=${encodeURIComponent(variantId)}`);
        apply(next);
        scrollTo({ top: 0, behavior: "instant" });
      }).catch((error) => {
        target.disabled = false;
        showError(error.message);
      });
    }
  });
  document.addEventListener("change", (event) => {
    if ("agree" in event.target.dataset) $("[data-start]").disabled = !event.target.checked;
  });
  document.addEventListener("input", (event) => {
    if (!event.target.dataset.text) return;
    fitText(event.target);
    setAnswer(Number(event.target.dataset.text), event.target.value);
  });
  $(".segments").addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    selectPart(part === 1 ? 2 : 1);
    $(`#tab-${part}`).focus({ preventScroll: true });
  });
  // The page may be put away: what is not saved yet is sent at once.
  document.addEventListener("visibilitychange", () => {
    if (!active() || ending) return;
    if (document.hidden) {
      if (Object.keys(pending).length) {
        api(`/attempts/${state.attempt.id}/answers`, "PATCH", { answers: pending }, { keepalive: JSON.stringify(pending).length < 20000 }).catch(() => {});
      }
    } else save();
  });
  addEventListener("online", () => { if (active()) save(); });
  setInterval(tick, 250);
  // Checks the clock and whether the exam was finished in another tab.
  setInterval(() => { if (active() && !document.hidden) save(); }, 60000);
  new ResizeObserver(() => document.documentElement.style.setProperty("--bar", `${$("[data-exam-bar]").offsetHeight}px`)).observe($("[data-exam-bar]"));

  load();
})();
