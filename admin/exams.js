// Online mock exams in the teacher panel: the queue, the review of part 2 and the list of variants.
(function (root) {
  "use strict";

  const { conditionMarkup, escapeHtml, matchTable, paragraphs, plural, points, rich } = root.ExamRender;
  const AUTOSAVE_MS = 1200;

  root.createAdminExams = function createAdminExams({ api, activatePanel, dayMonth, moscowDate, focusPanelHeading, onChange }) {
    const listPanel = document.querySelector("[data-panel='exams']");
    const reviewPanel = document.querySelector("[data-panel='exam-review']");
    const keysPanel = document.querySelector("[data-panel='exam-keys']");
    const reviewBody = reviewPanel.querySelector("[data-exam-review-body]");
    const reviewStatus = reviewPanel.querySelector("[data-exam-review-status]");
    const keysBody = keysPanel.querySelector("[data-exam-keys-body]");
    let overview = { waiting: [], active: [], variants: [] };
    let attempt = null;
    let returnPanel = "home";
    let onReturn = null;
    let openRequest = 0;
    let dirty = false;
    let timer = 0;
    // Saves go one after another: a late draft must not overwrite the sent review.
    let queue = Promise.resolve();

    async function reload() {
      overview = await api("/exams");
      renderList();
      return overview;
    }

    const timeOf = (value) => new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }).format(new Date(value));

    // ---- Variants ----

    function renderList() {
      listPanel.querySelector("[data-exams-active]").innerHTML = overview.active.length
        ? `<strong>Сейчас пишут:</strong> ${overview.active.map((item) => `${escapeHtml(item.studentName)}, «${escapeHtml(item.title)}», до ${timeOf(item.deadlineAt)} по Москве`).join("; ")}` : "";
      listPanel.querySelector("[data-exams-list]").innerHTML = overview.variants.length ? overview.variants.map((item) => `
        <div class="exam-variant"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.sourceLabel)}. ${item.finishedCount
          ? `Написан ${item.finishedCount} ${plural(item.finishedCount, "раз", "раза", "раз")}` : "Ещё никто не писал"}</span></div>
          <label class="exam-switch"><input type="checkbox" data-publish-exam="${escapeHtml(item.id)}" ${item.isPublished ? "checked" : ""}><span>Показывать ученикам</span></label>
          <div class="exam-variant-actions"><button class="secondary-button" type="button" data-open-exam-keys="${escapeHtml(item.id)}">Ответы</button>
          <a class="text-button" href="/exam/?variant=${encodeURIComponent(item.id)}" target="_blank" rel="noopener">Открыть как ученик</a></div></div>`).join("")
        : '<p class="detail-empty">Пробники ещё не загружены на сервер.</p>';
    }

    async function openList() {
      const message = listPanel.querySelector("[data-exams-message]");
      message.textContent = "";
      try { await reload(); } catch (error) { message.textContent = error.message; }
    }

    listPanel.addEventListener("change", async (event) => {
      const input = event.target.closest("[data-publish-exam]");
      if (!input) return;
      const message = listPanel.querySelector("[data-exams-message]");
      input.disabled = true;
      message.textContent = "";
      try {
        await api(`/exams/variants/${input.dataset.publishExam}`, { method: "PATCH", body: JSON.stringify({ isPublished: input.checked }) });
      } catch (error) {
        input.checked = !input.checked;
        message.textContent = error.message;
      } finally { input.disabled = false; }
    });
    listPanel.addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-exam-keys]");
      if (button) void openKeys(button.dataset.openExamKeys);
    });

    // ---- Answers of part 1 ----

    function optionsMarkup(task, right = "") {
      if (task.kind === "match") return matchTable(task, (row) => (right ? `<i title="Верный ответ">${right[row]}</i>` : ""));
      return task.options ? `<ol class="exam-plain">${task.options.map((item, index) => `<li><b>${index + 1}</b> ${rich(item)}</li>`).join("")}</ol>` : "";
    }

    async function openKeys(id) {
      keysBody.innerHTML = '<p class="detail-empty">Загружаем…</p>';
      keysPanel.querySelector("h1").textContent = "Ответы";
      if (!activatePanel("exam-keys")) return;
      try {
        const variant = await api(`/exams/variants/${id}`);
        keysPanel.querySelector("h1").textContent = `${variant.title}: ответы`;
        keysPanel.querySelector("[data-exam-keys-source]").textContent = `${variant.sourceLabel}. Если исправить ответ, баллы за уже сданные работы пересчитаются.`;
        keysBody.innerHTML = variant.content.tasks.slice(0, 16).map((task) => `<details class="admin-surface exam-key"><summary><b>${task.n}</b><span>${rich(task.paras[0])}</span></summary>
          <div class="exam-condition">${conditionMarkup(task)}${optionsMarkup(task)}</div></details>
          <form class="exam-key-form" data-exam-key="${task.n}" data-variant="${escapeHtml(variant.id)}"><label>Ответ на ${task.n}<input name="key" inputmode="numeric" autocomplete="off" maxlength="6" value="${variant.answerKey[task.n]}" data-saved="${variant.answerKey[task.n]}"></label>
          <button class="secondary-button" type="submit" hidden>Сохранить</button><span role="status"></span></form>`).join("");
      } catch (error) {
        keysBody.innerHTML = `<p class="admin-message">${escapeHtml(error.message)}</p>`;
      }
    }

    keysBody.addEventListener("input", (event) => {
      const form = event.target.closest("[data-exam-key]");
      if (!form) return;
      form.querySelector("button").hidden = event.target.value.trim() === event.target.dataset.saved;
      form.querySelector("[role='status']").textContent = "";
    });
    keysBody.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const input = form.elements.key;
      const button = form.querySelector("button");
      const status = form.querySelector("[role='status']");
      const value = input.value.trim();
      if (!/^[1-6]{1,6}$/.test(value)) { status.textContent = "Только цифры от 1 до 6, без пробелов"; return; }
      button.disabled = true;
      try {
        const variant = await api(`/exams/variants/${form.dataset.variant}`, { method: "PATCH", body: JSON.stringify({ answerKey: { [form.dataset.examKey]: value } }) });
        input.value = input.dataset.saved = variant.answerKey[form.dataset.examKey];
        button.hidden = true;
        status.textContent = "Сохранено";
      } catch (error) {
        status.textContent = error.message;
      } finally { button.disabled = false; }
    });
    keysPanel.querySelector("[data-close-exam-keys]").addEventListener("click", () => {
      if (activatePanel("exams")) focusPanelHeading("exams");
    });

    // ---- Review of part 2 ----

    function part1Markup() {
      const tasks = attempt.content.tasks;
      return `<details class="admin-surface exam-part1"><summary><span>Первая часть</span><strong>${attempt.part1Score} из ${attempt.part1Max}</strong>
        <span class="exam-marks">${attempt.part1.map((item) => `<i class="${item.points === item.max ? "is-full" : item.points ? "is-some" : ""}">${item.n}</i>`).join("")}</span></summary>
        ${attempt.part1.map((item) => `<details class="exam-part1-task"><summary><b>${item.n}</b><span>Ответ ${escapeHtml(item.answer.replaceAll("0", "–")) || "не дан"}, верно ${item.right}</span><strong>${item.points} из ${item.max}</strong></summary>
          <div class="exam-condition">${conditionMarkup(tasks[item.n - 1])}${optionsMarkup(tasks[item.n - 1], item.right)}</div></details>`).join("")}</details>`;
    }

    function taskMarkup(item) {
      const answer = item.answer.trim();
      const suggested = item.points === null && !answer ? 0 : item.points;
      return `<section class="admin-surface exam-task" data-exam-task="${item.n}" aria-label="Задание ${item.n}">
        <div class="exam-task-work"><h2>Задание ${item.n}</h2><details open><summary>Условие</summary><div class="exam-condition">${conditionMarkup(attempt.content.tasks[item.n - 1])}</div></details>
          <div class="exam-answer${answer ? "" : " is-empty"}">${answer ? escapeHtml(answer) : "Ответа нет"}</div></div>
        <div class="exam-task-mark"><fieldset><legend>Баллы</legend><div>${Array.from({ length: item.max + 1 }, (_, value) => `<label><input type="radio" name="exam-score-${item.n}" value="${value}" ${suggested === value ? "checked" : ""}><span>${value}</span></label>`).join("")}</div></fieldset>
          <label>Комментарий<textarea rows="3" maxlength="4000" data-exam-comment placeholder="Что верно, чего не хватило">${escapeHtml(item.comment)}</textarea></label></div></section>`;
    }

    function readForm(accept) {
      const scores = {};
      const comments = {};
      for (const block of reviewBody.querySelectorAll("[data-exam-task]")) {
        const task = block.dataset.examTask;
        const checked = block.querySelector("input:checked");
        if (checked) scores[task] = Number(checked.value);
        const comment = block.querySelector("textarea").value.trim();
        if (comment) comments[task] = comment;
      }
      return { scores, comments, teacherComment: reviewBody.querySelector("[data-exam-teacher-comment]").value.trim(), accept };
    }

    function renderTotal() {
      const { scores } = readForm(false);
      const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
      const left = attempt.part2.length - Object.keys(scores).length;
      reviewBody.querySelector("[data-exam-total]").innerHTML = `<strong>${attempt.part1Score + total} из ${attempt.maxScore}</strong><span>вторая часть ${total} из ${attempt.part2Max}${left ? `, без баллов ${left} ${plural(left, "задание", "задания", "заданий")}` : ""}</span>`;
    }

    function renderAttempt() {
      const accepted = attempt.status === "accepted";
      const late = attempt.finishReason === "time" ? ", время вышло" : "";
      reviewPanel.querySelector("h1").textContent = attempt.studentName;
      reviewPanel.querySelector("[data-exam-review-subtitle]").textContent = `${attempt.title}${attempt.attemptNumber > 1 ? `, попытка ${attempt.attemptNumber}` : ""}. Сдан ${dayMonth(moscowDate(attempt.finishedAt))} в ${timeOf(attempt.finishedAt)}${late}`;
      reviewBody.innerHTML = `${part1Markup()}
        <details class="admin-surface exam-source"><summary>Текст к заданиям 17–20</summary><div class="exam-condition">${paragraphs(attempt.content.text.paras)}<p>${rich(attempt.content.text.source)}</p></div></details>
        ${attempt.part2.map(taskMarkup).join("")}
        <section class="admin-surface exam-final"><label>Общий комментарий ученику<textarea rows="4" maxlength="6000" data-exam-teacher-comment placeholder="Необязательно">${escapeHtml(attempt.teacherComment)}</textarea></label>
          <label class="exam-switch"><input type="checkbox" data-exam-retake ${attempt.retakeAllowed ? "checked" : ""}><span>Разрешить написать этот пробник ещё раз</span></label></section>
        <div class="exam-send"><p data-exam-total></p><button class="primary-button" type="button" data-send-exam-review>${accepted ? "Сохранить изменения" : "Отправить ученику"}</button></div>`;
      reviewBody.querySelector(".exam-send").prepend(reviewStatus);
      dirty = false;
      reviewStatus.textContent = accepted ? "Проверка у ученика" : "Черновик сохраняется сам, ученик его не видит";
      renderTotal();
    }

    function save(accept) {
      clearTimeout(timer);
      const id = attempt.attemptId;
      const body = JSON.stringify(readForm(accept));
      dirty = false;
      const request = queue.then(() => api(`/exams/attempts/${id}/review`, { method: "PUT", body }));
      queue = request.catch(() => { dirty = true; });
      return request;
    }

    async function saveDraft() {
      const id = attempt.attemptId;
      reviewStatus.textContent = "Сохраняем…";
      try {
        await save(false);
        if (attempt?.attemptId === id && !dirty) reviewStatus.textContent = "Черновик сохранён, ученик его не видит";
      } catch (error) {
        if (attempt?.attemptId === id) reviewStatus.textContent = `Черновик не сохранён: ${error.message}`;
      }
    }

    function changed(event) {
      if (event.target.matches("[data-exam-retake]") || !attempt) return;
      dirty = true;
      renderTotal();
      clearTimeout(timer);
      if (attempt.status === "accepted") reviewStatus.textContent = "Изменения не сохранены";
      else timer = setTimeout(saveDraft, AUTOSAVE_MS);
    }
    reviewBody.addEventListener("input", changed);

    async function openReview(id, from, returned = null) {
      const request = ++openRequest;
      attempt = null;
      returnPanel = from;
      onReturn = returned;
      reviewPanel.querySelector("[data-exam-review-return]").textContent = from === "home" ? "Сегодня" : "Карточка ученика";
      reviewPanel.querySelector("h1").textContent = "Пробник";
      reviewPanel.querySelector("[data-exam-review-subtitle]").textContent = "";
      reviewPanel.append(reviewStatus);
      reviewStatus.textContent = "Загружаем…";
      reviewBody.replaceChildren();
      if (!activatePanel("exam-review")) return;
      try {
        await queue;
        const payload = await api(`/exams/attempts/${id}`);
        if (request !== openRequest) return;
        attempt = payload;
        renderAttempt();
        focusPanelHeading("exam-review");
      } catch (error) {
        if (request === openRequest) reviewStatus.textContent = error.message;
      }
    }

    async function close() {
      const back = onReturn;
      if (!activatePanel(returnPanel)) return;
      if (back) back();
      else focusPanelHeading(returnPanel);
    }

    reviewPanel.addEventListener("click", async (event) => {
      if (event.target.closest("[data-close-exam-review]")) { await close(); return; }
      const button = event.target.closest("[data-send-exam-review]");
      if (!button) return;
      const { scores } = readForm(true);
      const missing = attempt.part2.find((item) => scores[item.n] === undefined);
      if (missing) {
        const block = reviewBody.querySelector(`[data-exam-task="${missing.n}"]`);
        reviewStatus.textContent = `Поставьте баллы за задание ${missing.n}`;
        block.scrollIntoView({ block: "center" });
        block.querySelector("input").focus({ preventScroll: true });
        return;
      }
      button.disabled = true;
      reviewStatus.textContent = "Отправляем…";
      const id = attempt.attemptId;
      try {
        const payload = await save(true);
        if (attempt?.attemptId === id) {
          attempt = payload;
          renderAttempt();
          reviewStatus.textContent = `Отправлено: ${points(attempt.part1Score + attempt.part2Score)} из ${attempt.maxScore}`;
        }
        await reload();
        onChange();
      } catch (error) {
        if (attempt?.attemptId === id) reviewStatus.textContent = error.message;
      } finally { button.disabled = false; }
    });
    reviewBody.addEventListener("change", async (event) => {
      const input = event.target.closest("[data-exam-retake]");
      if (!input) return;
      input.disabled = true;
      try {
        await api(`/exams/attempts/${attempt.attemptId}/retake`, { method: "PUT", body: JSON.stringify({ allowed: input.checked }) });
        attempt.retakeAllowed = input.checked;
        reviewStatus.textContent = input.checked ? "Ученик может написать пробник ещё раз" : "Новая попытка закрыта";
      } catch (error) {
        input.checked = !input.checked;
        reviewStatus.textContent = error.message;
      } finally { input.disabled = false; }
    });

    // Asked before the panel is changed. A draft is saved on the way out.
    function leaveReview() {
      if (attempt && dirty) {
        if (attempt.status === "accepted") {
          if (!window.confirm("Изменения в проверке не сохранены. Уйти без сохранения?")) return false;
        } else void saveDraft();
      }
      clearTimeout(timer);
      attempt = null;
      dirty = false;
      openRequest += 1;
      return true;
    }
    window.addEventListener("beforeunload", (event) => { if (attempt && dirty) event.preventDefault(); });

    // ---- Student card ----

    async function renderStudent(pane, studentId, open) {
      pane.innerHTML = '<section class="detail-block"><h3>Пробники онлайн</h3><p class="detail-empty">Загружаем…</p></section>';
      const block = pane.firstElementChild;
      try {
        const { attempts } = await api(`/exams/students/${studentId}`);
        if (!block.isConnected) return;
        block.innerHTML = `<h3>Пробники онлайн</h3>${attempts.length ? attempts.toReversed().map((item) => {
          const title = `${escapeHtml(item.title)}${item.attemptNumber > 1 ? `, попытка ${item.attemptNumber}` : ""}`;
          if (item.status === "active") return `<div class="today-row"><div><strong>${title}</strong><span>Пишет сейчас, до ${timeOf(item.deadlineAt)} по Москве</span></div></div>`;
          const accepted = item.status === "accepted";
          const score = accepted ? `${item.part1Score + item.part2Score} из ${item.maxScore}: первая часть ${item.part1Score}, вторая ${item.part2Score}` : `Первая часть ${item.part1Score} из ${item.part1Max}, вторая ждёт проверки`;
          return `<div class="today-row"><div><strong>${title}</strong><span>${score}</span><span>Сдан ${dayMonth(moscowDate(item.finishedAt))}</span></div>
            <button class="${accepted ? "secondary-button" : "primary-button"}" type="button" data-card-exam="${item.attemptId}">${accepted ? "Открыть" : "Проверить"}</button></div>`;
        }).join("") : '<p class="detail-empty">Ученик ещё не писал пробники на сайте.</p>'}`;
        block.addEventListener("click", (event) => {
          const button = event.target.closest("[data-card-exam]");
          if (button) open(button.dataset.cardExam);
        });
      } catch (error) {
        if (block.isConnected) block.innerHTML = `<h3>Пробники онлайн</h3><p class="detail-empty">${escapeHtml(error.message)}</p>`;
      }
    }

    return { leaveReview, openList, openReview, reload, renderStudent, waiting: () => overview.waiting };
  };
})(window);
