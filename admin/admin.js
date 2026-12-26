"use strict";

(() => {
  const studentList = document.querySelector("[data-student-list]");
  const tableState = document.querySelector("[data-table-state]");
  const adminMessage = document.querySelector("[data-admin-message]");
  const inboxList = document.querySelector("[data-inbox-list]");
  const inboxState = document.querySelector("[data-inbox-state]");
  const homeworkList = document.querySelector("[data-homework-list]");
  const homeworkState = document.querySelector("[data-homework-state]");
  const homeworkMessage = document.querySelector("[data-homework-message]");
  const todayMessage = document.querySelector("[data-today-message]");
  const threadList = document.querySelector("[data-thread-list]");
  const conversationHost = document.querySelector("[data-inline-message-host]");
  const conversationBody = document.querySelector("[data-conversation-body]");
  const workReviewPanel = document.querySelector("[data-work-review-panel]");
  const workReviewBody = workReviewPanel.querySelector("[data-work-review-body]");
  const workReviewMessage = workReviewPanel.querySelector("[data-work-review-message]");
  const studentDetail = document.querySelector("[data-student-detail]");
  const studentBrowse = document.querySelector("[data-student-browse]");
  const studentSearch = document.querySelector("[data-student-search]");
  const scheduleList = document.querySelector("[data-schedule-list]");
  const scheduleState = document.querySelector("[data-schedule-state]");
  const scheduleMessage = document.querySelector("[data-schedule-message]");
  const settingsList = document.querySelector("[data-settings-list]");
  const settingsState = document.querySelector("[data-settings-state]");
  const studentDialog = document.querySelector("[data-student-dialog]");
  const studentForm = document.querySelector("[data-student-form]");
  const linkDialog = document.querySelector("[data-link-dialog]");
  const generatedLink = document.querySelector("[data-generated-link]");
  const studyPlanDialog = document.querySelector("[data-study-plan-dialog]");
  const studyPlanForm = document.querySelector("[data-study-plan-form]");
  const planTopicCounts = studyPlanForm.querySelector("[data-plan-topic-counts]");
  const testBrowser = document.querySelector("[data-test-browser]");
  const testList = document.querySelector("[data-test-list]");
  const testEditor = document.querySelector("[data-test-editor]");
  const testEditorForm = document.querySelector("[data-test-editor-form]");
  const materialList = document.querySelector("[data-material-list]");
  const materialState = document.querySelector("[data-material-state]");
  const materialDialog = document.querySelector("[data-material-dialog]");
  const materialForm = document.querySelector("[data-material-form]");
  const conversationDialog = document.querySelector("[data-conversation-dialog]");
  const conversationForm = document.querySelector("[data-conversation-form]");
  const feedbackRenderer = window.EGE_FEEDBACK_RENDERER;
  const workViewer = window.EGE_WORK_VIEWER;
  const { buildTeacherChecklist, rankTopicsForReview } = window.EGE_FRONTEND_STATE;
  const scoreNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

  let students = [];
  let submissions = [];
  let homeworkSubmissions = [];
  let mockSubmissions = [];
  let activeWorkReview = null;
  let activePanel = "home";
  let reviewReturn = "homework";
  let reviewTrigger = null;
  let visibleWorkKeys = [];
  let remainingReviewKeys = [];
  let inboxItems = [];
  let inboxCounts = { unseenTests: 0, unseenWorks: 0, unreadMessages: 0, total: 0 };
  let activeInboxKind = "all";
  let scheduleEvents = [];
  let courseTopics = [];
  let courseSections = [];
  let activePlanStudent = null;
  let activeStudyPlan = null;
  let studyPlanRequest = 0;
  let activeStudentDetails = null;
  let previewSignature = null;
  let adminTests = [];
  let activeAdminTest = null;
  let materials = [];
  let activeStudentTab = null;
  let studentReturn = "students";
  let studentMessages = [];
  let messageSubject = null;
  let today = null;
  let todayLoadedAt = 0;
  let showAllOverdue = false;
  let reviewFiles = [];
  let reviewTotal = 0;
  let openedWork = null;
  let scheduleLoaded = false;
  const loadedPanels = new Set();
  const checklistSections = new Map();
  let studentRequest = 0;
  let workQueueLoaded = false;
  let inboxLoaded = false;
  let progressRun = 0;
  const progressByStudent = new Map();
  const conversationThreads = new Map();
  const studentReviewFilters = new Map();
  const pendingLessonCheckmarks = new Set();
  // Below this result a test or a second part is shown in red.
  const LOW_SCORE = 60;
  const LONG_WAIT_DAYS = 5;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  let activeConversation = null;
  let examReturn = "home";
  const adminExams = window.createAdminExams({ api, activatePanel, dayMonth, moscowDate, focusPanelHeading, onChange: renderToday });

  const statusNames = {
    pending_activation: "Ожидает активации", active: "Активен",
    blocked: "Заблокирован", archived: "В архиве",
  };
  const submissionStatusNames = {
    submitted: "На проверке", in_review: "На проверке",
    needs_revision: "На доработке", accepted: "Проверено",
  };
  const eventTypeNames = {
    lesson: "Занятие", test_deadline: "Тест",
    homework_deadline: "Вторая часть", thematic_mock: "Пробник",
  };
  const materialStatusNames = { published: "Опубликован", hidden: "Скрыт", archived: "В архиве" };
  const materialScopeNames = { course: "Весь курс", section: "Раздел", topic: "Тема" };
  let sectionNames = {
    human_society: "Человек и общество / духовная культура",
    social_relations: "Социальные отношения", economics: "Экономика", politics: "Политика", law: "Право",
  };

  function escapeHtml(value) {
    const span = document.createElement("span");
    span.textContent = value == null ? "" : String(value);
    return span.innerHTML;
  }

  const iconPaths = {
    home: '<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',
    work: '<path d="m2 9 10-5 10 5-10 5zM5 11v6c4 3 10 3 14 0v-6m3-2v6"/>',
    layers: '<path d="m12 3 10 5-10 5L2 8zm10 9-10 5-10-5m20 4-10 5-10-5"/>',
    chart: '<path d="M5 20v-6m7 6V9m7 11V4"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    chat: '<path d="M4 5h16v12H9l-5 4zm4 5h8m-8 3h5"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="m10 3-.7 2.4-2.1 1.2-2.4-.6-2 3.5 1.8 1.8v2.4L2.8 15l2 3.5 2.4-.6 2.1 1.2L10 21h4l.7-1.9 2.1-1.2 2.4.6 2-3.5-1.8-1.3v-2.4l1.8-1.8-2-3.5-2.4.6-2.1-1.2L14 3z"/>',
    bell: '<path d="M5 17h14l-2-4V9a5 5 0 0 0-10 0v4zm5 3a2 2 0 0 0 4 0"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    chevron: '<path d="m7 10 5 5 5-5"/>',
    file: '<path d="M6 3h8l5 5v13H6zm8 0v6h5m-9 4h5m-5 4h5"/>',
    checked: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    people: '<circle cx="9" cy="8" r="3"/><path d="M2 20v-2a6 6 0 0 1 6-4h2a6 6 0 0 1 6 4v2zm15-15a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v2"/>',
    "arrow-right": '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    "arrow-left": '<path d="M20 12H5m6 6-6-6 6-6"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    paperclip: '<path d="m8 13 7-7a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8m-1 10 5-5"/>',
    send: '<path d="m3 11 18-8-8 18-3-7zm7 3 11-11"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  };

  function icon(name) {
    return `<svg class="admin-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${iconPaths[name]}</svg>`;
  }
  document.querySelectorAll("[data-admin-icon]").forEach((node) => {
    node.innerHTML = icon(node.dataset.adminIcon);
    node.setAttribute("aria-hidden", "true");
  });

  function initials(name) {
    return name?.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("").toLocaleUpperCase("ru") || "—";
  }

  function avatar(name) {
    const tone = Array.from(name || "").reduce((sum, letter) => sum + letter.codePointAt(0), 0) % 4;
    return `<span class="avatar tone-${tone}" aria-hidden="true">${escapeHtml(initials(name))}</span>`;
  }

  // Pixel picture of a course section, the same set as in the student cabinet.
  const SECTION_STICKERS = new Set(["human_society", "social_relations", "economics", "politics", "law"]);
  function sectionSticker(sectionId) {
    return SECTION_STICKERS.has(sectionId) ? `<img class="section-sticker" src="/assets/stickers/section-${sectionId}.svg" alt="">` : "";
  }

  function topicSticker(topicId) {
    return sectionSticker(courseTopics.find((topic) => topic.id === topicId)?.sectionId);
  }

  function workStatus(item) {
    return `<span class="status status-${item.status}">${submissionStatusNames[item.status] || escapeHtml(item.status)}</span>`;
  }

  function shortDate(value) {
    return value ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" }).format(new Date(value)) : "—";
  }

  function dateTime(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  }

  function dateOnly(value) {
    if (!value) return "—";
    const raw = String(value).slice(0, 10);
    const [year, month, day] = raw.split("-").map(Number);
    return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).format(new Date(year, month - 1, day, 12));
  }

  function rawDate(value) { return value ? String(value).slice(0, 10) : ""; }

  function moscowDate(value) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(value));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function todayMoscow() { return moscowDate(Date.now()); }

  // Calendar days between a YYYY-MM-DD date and today, both in Moscow.
  function daysAgo(date) {
    return Math.round((Date.parse(todayMoscow()) - Date.parse(date)) / 86400000);
  }

  function dayMonth(date, options = {}) {
    return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", ...options, timeZone: "UTC" })
      .format(new Date(`${rawDate(date)}T12:00:00Z`));
  }

  function relativeDay(date) {
    const days = daysAgo(date);
    return days === 0 ? "сегодня" : days === 1 ? "вчера" : days === -1 ? "завтра" : dayMonth(date);
  }

  function plural(count, one, few, many) {
    const tens = count % 100;
    const units = count % 10;
    if (tens > 10 && tens < 20) return many;
    return units === 1 ? one : units > 1 && units < 5 ? few : many;
  }

  function formatBytes(value) {
    const bytes = Number(value || 0);
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} МБ`;
  }

  function submissionFiles(item) {
    if (item.type === "homework" && Array.isArray(item.files) && item.files.length) return item.files;
    if (!item.fileName) return [];
    return [{
      fileName: item.fileName,
      sizeBytes: item.sizeBytes,
      downloadUrl: item.downloadUrl,
    }];
  }

  function topicShort(id) {
    const topic = courseTopics.find((item) => item.id === id);
    return topic ? `Тема ${topic.lesson}` : id || "";
  }

  function topicLine(id) {
    const topic = courseTopics.find((item) => item.id === id);
    return topic ? `Тема ${topic.lesson}. ${topic.title}` : id || "";
  }

  function workLine(work) {
    return work.type === "mock" ? `Пробник. ${workTitle(work)}` : `Вторая часть. ${topicLine(work.topicId)}`;
  }

  function isWaiting(work) {
    return work.status === "submitted" || work.status === "in_review";
  }

  function submittedDate(work) { return work.submittedAt || work.updatedAt; }

  function submissionFilesMarkup(files) {
    if (!files.length) return '<span class="secondary-copy">Файл не загружен</span>';
    return `<div class="submission-files">${files.map((file, index) => `<div class="submission-file"><div><strong>${escapeHtml(feedbackRenderer.displayFilename(file.fileName))}</strong><span class="secondary-copy">${file.sizeBytes === null || file.sizeBytes === undefined ? "Размер не указан" : formatBytes(file.sizeBytes)}${files.length > 1 ? ` · файл ${index + 1} из ${files.length}` : ""}</span></div>${file.downloadUrl ? `<a class="action-button" href="${escapeHtml(file.downloadUrl)}">Скачать</a>` : ""}</div>`).join("")}</div>`;
  }

  function homeworkDownloadsMarkup(item) {
    if (item.type !== "homework") return "";
    const files = submissionFiles(item).filter((file) => file.downloadUrl);
    if (!files.length) return "";
    if (files.length === 1) {
      return `<a class="action-button" href="${escapeHtml(files[0].downloadUrl)}">Скачать работу</a>`;
    }
    return `<details class="work-downloads"><summary class="action-button">Файлы работы (${files.length})</summary>${submissionFilesMarkup(files)}</details>`;
  }

  function conversationFileMime(file) {
    const extension = file.name.split(".").pop()?.toLowerCase();
    return ({
      pdf: "application/pdf",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
    })[extension] || file.type || "application/octet-stream";
  }

  function conversationTextHeaders(text) {
    if (!text) return {};
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const encoded = btoa(binary);
    const parts = encoded.match(/.{1,7000}/g) || [];
    if (parts.length > 4) throw new Error("Для сообщения с файлом сократите текст.");
    return Object.fromEntries([
      ["x-message-text-parts", String(parts.length)],
      ...parts.map((part, index) => [`x-message-text-${index + 1}`, part]),
    ]);
  }

  function conversationAttachmentMarkup(attachment) {
    return `<div class="conversation-attachment"><span><strong>${escapeHtml(feedbackRenderer.displayFilename(attachment.originalFilename))}</strong><small>${formatBytes(attachment.sizeBytes)}</small></span><a class="action-button" href="${escapeHtml(attachment.downloadUrl)}">Скачать</a></div>`;
  }

  function conversationAttachmentPickerMarkup(id) {
    return `<div class="conversation-attachment-control"><label class="conversation-file-button" for="${id}">Прикрепить файл<input id="${id}" name="attachment" type="file" accept=".pdf,.docx,.jpg,.jpeg,.png"></label><div class="conversation-selected-file" data-conversation-selected-file hidden><span><strong data-conversation-file-name></strong><small data-conversation-file-size></small></span><button type="button" data-remove-conversation-file>Убрать</button></div></div>`;
  }

  function resetConversationAttachment(form) {
    const input = form.elements.attachment;
    if (input) input.value = "";
    const selected = form.querySelector("[data-conversation-selected-file]");
    if (selected) selected.hidden = true;
    const name = form.querySelector("[data-conversation-file-name]");
    const size = form.querySelector("[data-conversation-file-size]");
    if (name) name.textContent = "";
    if (size) size.textContent = "";
  }

  function showConversationAttachment(form, status) {
    const file = form.elements.attachment?.files[0];
    if (!file) {
      resetConversationAttachment(form);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      status.textContent = "Файл должен быть не больше 10 МБ.";
      resetConversationAttachment(form);
      return;
    }
    form.querySelector("[data-conversation-file-name]").textContent = file.name;
    form.querySelector("[data-conversation-file-size]").textContent = formatBytes(file.size);
    form.querySelector("[data-conversation-selected-file]").hidden = false;
  }

  async function sendConversationMessage(type, id, body, file) {
    const route = `/conversations/${encodeURIComponent(type)}/${encodeURIComponent(id)}/messages`;
    if (!file) return api(route, { method: "POST", body: JSON.stringify({ body }) });
    return api(`${route}/file`, {
      method: "POST",
      headers: {
        "content-type": conversationFileMime(file),
        "x-file-name": encodeURIComponent(file.name),
        ...conversationTextHeaders(body),
      },
      body: file,
    });
  }

  function topicName(id) {
    if (!id) return "—";
    const topic = courseTopics.find((item) => item.id === id);
    return topic ? `Тема №${String(topic.lesson).padStart(2, "0")} — ${topic.title}` : id;
  }

  async function api(path, options = {}) {
    const response = await fetch(`/api/admin${path}`, {
      credentials: "same-origin",
      ...options,
      headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers || {}) },
    });
    const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error?.message || "Не удалось выполнить действие");
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function renderInboxSummary() {
    const counts = {
      all: Number(inboxCounts.total || 0),
      test: Number(inboxCounts.unseenTests || 0),
      work: Number(inboxCounts.unseenWorks || 0),
      message: Number(inboxCounts.unreadMessages || 0),
    };
    document.querySelectorAll("[data-inbox-kind]").forEach((button) => {
      const selected = button.dataset.inboxKind === activeInboxKind;
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.querySelector("[data-inbox-filter-count]").textContent = String(counts[button.dataset.inboxKind] || 0);
    });
  }

  function conversationKind(type) {
    if (type === "homework") return "ДЗ второй части";
    if (type === "mock") return "Тематический пробник";
    return "Тест";
  }

  function updateFilterOptions() {
    const choices = students.filter((student) => student.status !== "archived")
      .map((student) => `<option value="${student.id}">${escapeHtml(student.name)}</option>`).join("");
    const select = document.querySelector("[data-schedule-filter='student']");
    const current = select.value;
    select.innerHTML = `<option value="">Все ученики</option>${choices}`;
    select.value = current;
  }

  function reviewErrorRowMarkup() {
    return `<div class="review-error-row" data-review-error-row><label>№ задания<input type="number" min="1" max="99" data-review-error-task placeholder="необязательно"></label><label>Кратко об ошибке<input type="text" maxlength="300" data-review-error-title placeholder="Например, перепутаны признаки"></label><label>Комментарий<input type="text" maxlength="4000" data-review-error-comment placeholder="Что повторить"></label><button class="action-button" type="button" data-remove-review-error aria-label="Убрать ошибку">×</button></div>`;
  }

  function reviewHistoryMarkup(work) {
    const reviews = work.reviewHistory || [];
    if (!reviews.length) return '<p class="secondary-copy">Оценённых редакций пока нет.</p>';
    return `<ol class="review-history">${reviews.map((review) => `<li>${icon("file")}<div><strong>Версия ${review.revision}</strong><span class="secondary-copy">${dateTime(review.reviewedAt)}</span></div><strong>${review.scorePercent}%</strong></li>`).join("")}</ol>`;
  }

  function workReviewMarkup(item) {
    const isHomework = item.type === "homework";
    const decisions = [["accepted", "Принято"], ["needs_revision", "Нужно исправить"]];
    const score = isHomework ? `
        <label class="review-score-field">Выполнено, %
          <input data-review-score type="number" inputmode="numeric" min="0" max="100" step="1" value="${item.reviewScorePercent ?? ""}" placeholder="0–100">
        </label>` : "";
    const errors = isHomework ? `
      <details class="review-options"><summary>Добавить ошибку в журнал</summary>
        <section class="review-errors">
          <div class="review-errors-heading">
            <span>Тема: ${escapeHtml(topicLine(item.topicId))}</span>
            <button class="action-button" type="button" data-add-review-error>Ещё ошибка</button>
          </div>
          <div data-review-error-list>${reviewErrorRowMarkup()}</div>
        </section>
      </details>` : "";
    const actions = remainingReviewKeys.length
      ? `<button class="primary-button" type="submit" data-save-review-next>Отправить и открыть следующую</button>
         <button class="secondary-button" type="submit" data-save-review>Отправить</button>`
      : '<button class="primary-button" type="submit" data-save-review>Отправить</button>';
    return `<form class="submission-review" data-work-review-form>
      <div class="review-verdict">${score}
        <fieldset class="review-decision"><legend>Решение</legend>
          <div>${decisions.map(([value, label]) => `<label><input type="radio" name="review-status" value="${value}" required${item.status === value ? " checked" : ""}><span>${label}</span></label>`).join("")}</div>
        </fieldset>
      </div>
      <div class="review-documents">
        <strong id="review-documents-title">Документ с разбором</strong>
        <div data-review-sent-files></div>
        <div data-review-files></div>
        <label class="review-drop"><span>${icon("paperclip")}Перетащите файл или выберите</span>
          <input type="file" multiple accept=".pdf,.docx,.jpg,.jpeg,.png" data-review-file-input aria-labelledby="review-documents-title"></label>
        <small>Word, PDF или фото, до 10 МБ</small>
      </div>
      <label>Комментарий, если нужен<textarea data-review-comment maxlength="4000">${escapeHtml(item.teacherComment)}</textarea></label>
      ${errors}
      <div data-review-message-slot></div>
      <div class="submission-review-actions">${actions}</div>
    </form>`;
  }

  function renderReviewFiles() {
    const target = workReviewBody.querySelector("[data-review-files]");
    if (!target) return;
    target.innerHTML = reviewFiles.map((file, index) => `<div class="review-file">${icon("file")}
      <span><strong>${escapeHtml(file.name)}</strong><small>${formatBytes(file.size)}</small></span>
      <button class="text-button" type="button" data-remove-review-file="${index}" aria-label="Убрать файл ${escapeHtml(file.name)}">Убрать</button></div>`).join("");
  }

  function addReviewFiles(files) {
    const problems = [];
    for (const file of files) {
      if (!/\.(pdf|docx|jpe?g|png)$/i.test(file.name)) problems.push(`«${file.name}» не подходит: нужен Word (.docx), PDF, JPG или PNG.`);
      else if (file.size > MAX_FILE_BYTES) problems.push(`«${file.name}» больше 10 МБ.`);
      else if (!file.size) problems.push(`«${file.name}» пустой.`);
      else if (!reviewFiles.some((known) => known.name === file.name && known.size === file.size)) reviewFiles.push(file);
    }
    workReviewMessage.classList.remove("is-saved");
    workReviewMessage.textContent = problems.join(" ");
    renderReviewFiles();
  }

  // Documents that already went to the student with this work.
  async function loadSentDocuments(work) {
    try {
      const { conversation } = await api(`/conversations/${work.type}/${work.id}`);
      const target = workReviewBody.querySelector("[data-review-sent-files]");
      if (activeWorkReview?.id !== work.id || activeWorkReview.type !== work.type || !target) return;
      const sent = (conversation?.messages || []).filter((message) => message.sender === "teacher")
        .flatMap((message) => (message.attachments || []).map((file) => ({ ...file, sentAt: message.createdAt })));
      target.innerHTML = sent.map((file) => `<div class="review-file is-sent">${icon("checked")}
        <span><strong>${escapeHtml(feedbackRenderer.displayFilename(file.originalFilename))}</strong><small>Отправлен ${relativeDay(moscowDate(file.sentAt))}</small></span>
        <a class="text-button" href="${escapeHtml(file.downloadUrl)}">Скачать</a></div>`).join("");
    } catch {
      // The list of earlier documents is a hint; reviewing works without it.
    }
  }

  function workTitle(item) {
    return item.type === "mock" ? (item.mock?.title || item.mockId) : topicName(item.topicId);
  }

  function workRows(items) {
    if (!items.length) return "";
    return `<table class="admin-table work-table"><thead><tr><th scope="col">Ученик</th><th scope="col">Тема</th><th scope="col">Тип работы</th><th scope="col">Статус</th><th scope="col">Дата</th><th scope="col"><span class="sr-only">Действия</span></th></tr></thead><tbody>${items.map((work) => {
      const key = `${work.type}:${work.id}`;
      const files = submissionFiles(work);
      return `<tr>
        <td data-label="Ученик"><span class="name-cell">${avatar(work.studentName)}<strong>${escapeHtml(work.studentName)}</strong></span></td>
        <td data-label="Тема"><button type="button" class="table-open" data-open-work-review="${key}">${escapeHtml(workTitle(work))}</button></td>
        <td data-label="Тип работы"><span class="type-tag">${icon("file")}${work.type === "mock" ? "Пробник" : "Вторая часть"}</span></td>
        <td data-label="Статус">${workStatus(work)}</td>
        <td data-label="Отправлено">${shortDate(work.submittedAt || work.updatedAt)}</td>
        <td class="table-actions"><details class="row-menu"><summary class="utility-button" aria-label="Действия с работой">${icon("more")}</summary>
          <div class="action-menu"><button type="button" data-open-work-review="${key}">Открыть проверку</button><button type="button" data-open-work-conversation="${key}">Переписка</button>
            ${files.filter((file) => file.downloadUrl).map((file) => `<a href="${escapeHtml(file.downloadUrl)}">Скачать ${escapeHtml(file.fileName)}</a>`).join("")}
          </div>
        </details></td>
      </tr>`;
    }).join("")}</tbody></table>`;
  }

  function workReviewButton(item) {
    const label = item.type === "mock" ? "Проверить пробник"
      : item.reviewScorePercent == null ? "Выставить процент" : "Изменить оценку";
    return `<button class="action-button" type="button" data-open-work-review="${item.type}:${item.id}">${label}</button>`;
  }

  function renderWorkInboxItem({ submission: item, label, occurredAt }) {
    const score = item.reviewScorePercent == null ? "" : ` · ${item.reviewScorePercent}%`;
    return `<article class="unified-inbox-card unified-inbox-compact">
      <div class="unified-inbox-copy">
        ${label ? `<p class="submission-kind">${escapeHtml(label)}</p>` : ""}
        <h2>${escapeHtml(item.studentName)}</h2><p>${escapeHtml(workTitle(item))}</p>
        <span>${dateTime(occurredAt)} · версия ${item.fileRevision} · ${submissionStatusNames[item.status] || escapeHtml(item.status)}${score}</span>
      </div>
      <div class="work-row-actions">${homeworkDownloadsMarkup(item)}${workReviewButton(item)}<button class="action-button" type="button" data-open-work-conversation="${item.type}:${item.id}">Переписка</button></div>
    </article>`;
  }

  function renderHomeworkQueue() {
    const allWorks = [...homeworkSubmissions, ...mockSubmissions].sort(
      (left, right) => new Date(right.submittedAt || right.updatedAt) - new Date(left.submittedAt || left.updatedAt),
    );
    const filter = document.querySelector("[data-homework-filter]").value;
    const section = document.querySelector("[data-homework-section]").value;
    const query = document.querySelector("[data-homework-search]").value.trim().toLocaleLowerCase("ru");
    const statuses = {
      all: () => true,
      ungraded: (work) => work.type === "homework" && work.reviewScorePercent == null,
      waiting: isWaiting,
      accepted: (work) => work.status === "accepted",
      needs_revision: (work) => work.status === "needs_revision",
    };
    const sectionsByTopic = new Map(courseTopics.map((topic) => [topic.id, topic.sectionId]));
    const visible = allWorks.filter((work) => statuses[filter](work)
      && (!section || (work.type === "mock" ? work.mock?.focusSection : sectionsByTopic.get(work.topicId)) === section)
      && `${work.studentName} ${workTitle(work)}`.toLocaleLowerCase("ru").includes(query));
    visibleWorkKeys = visible.map((work) => `${work.type}:${work.id}`);
    homeworkList.innerHTML = workRows(visible);
    homeworkList.hidden = !visible.length;
    homeworkState.hidden = Boolean(visible.length);
    homeworkState.textContent = allWorks.length ? "Работ по выбранным фильтрам нет." : "Отправленных работ пока нет.";
    renderToday();
  }

  async function reloadHomeworkQueue() {
    const button = document.querySelector("[data-reload-homework]");
    button.disabled = true;
    homeworkMessage.hidden = true;
    try {
      const [homework, mocks] = await Promise.all([api("/homework-submissions"), api("/mock-submissions")]);
      homeworkSubmissions = homework.submissions || [];
      mockSubmissions = (mocks.submissions || []).map((work) => ({ ...work, type: "mock" }));
      workQueueLoaded = true;
      renderHomeworkQueue();
      return true;
    } catch (error) {
      homeworkState.hidden = true;
      homeworkMessage.textContent = error.message;
      homeworkMessage.hidden = false;
      todayMessage.textContent = error.message;
      return false;
    } finally {
      button.disabled = false;
    }
  }

  function waitingWorks() {
    return [...homeworkSubmissions, ...mockSubmissions].filter(isWaiting)
      .sort((left, right) => new Date(submittedDate(left)) - new Date(submittedDate(right)));
  }

  function waitingNote(work) {
    const days = daysAgo(moscowDate(submittedDate(work)));
    const age = days <= 0 ? "Пришла сегодня" : `Ждёт ${days} ${plural(days, "день", "дня", "дней")}`;
    const graded = work.reviewScorePercent == null ? "" : `. Стоит ${work.reviewScorePercent}%, осталось выбрать решение`;
    return `<span class="today-note${days >= LONG_WAIT_DAYS ? " is-late" : ""}">${age}${graded}</span>`;
  }

  function todayRow(name, lines, action, art) {
    return `<div class="today-row">${art || avatar(name)}<div><strong>${escapeHtml(name)}</strong>${lines}</div>${action}</div>`;
  }

  function examNote(item) {
    const days = daysAgo(moscowDate(item.finishedAt));
    return `<span class="today-note${days >= LONG_WAIT_DAYS ? " is-late" : ""}">${days <= 0 ? "Сдан сегодня" : `Ждёт ${days} ${plural(days, "день", "дня", "дней")}`}. Первая часть ${item.part1Score} из ${item.part1Max}</span>`;
  }

  const EXAM_STICKER = '<img class="section-sticker" src="/assets/progress/progress3.png" alt="">';

  // The dog reads while works are waiting. Isaac appears only when everything is done.
  function renderTodayHero(works, exams, count) {
    const sticker = document.querySelector("[data-today-sticker]");
    const source = count ? "/assets/progress/progress5.png" : "/assets/stickers/isaac.svg";
    if (sticker.getAttribute("src") !== source) sticker.src = source;
    sticker.hidden = false;
    const oldest = [
      ...works.map((work) => [submittedDate(work), `data-open-work-review="${work.type}:${work.id}"`]),
      ...exams.map((item) => [item.finishedAt, `data-open-exam-review="${item.attemptId}"`]),
    ].sort((left, right) => new Date(left[0]) - new Date(right[0]))[0]?.[1];
    document.querySelector("[data-today-actions]").innerHTML = oldest
      ? `<button class="primary-button" type="button" ${oldest}>${works.length + exams.length > 1 ? "Начать с самой давней" : "Проверить работу"}</button>` : "";
  }

  function renderTodayWaiting(works, exams, messages) {
    const target = document.querySelector("[data-today-waiting]");
    const tests = inboxItems.filter((item) => item.kind === "test");
    const low = new Set(tests.filter((item) => item.percentage !== null && item.percentage < LOW_SCORE).map((item) => item.studentId)).size;
    const rows = works.map((work) => todayRow(work.studentName, `<span>${escapeHtml(workLine(work))}</span>${waitingNote(work)}`,
      `<button class="primary-button" type="button" data-open-work-review="${work.type}:${work.id}">Проверить</button>`, work.type === "mock" ? EXAM_STICKER : topicSticker(work.topicId)));
    rows.push(...exams.map((item) => todayRow(item.studentName, `<span>${escapeHtml(item.title)}, вторая часть</span>${examNote(item)}`,
      `<button class="primary-button" type="button" data-open-exam-review="${item.attemptId}">Проверить</button>`, EXAM_STICKER)));
    rows.push(...messages.map((item) => todayRow(item.studentName,
      `<span>Сообщение: «${escapeHtml(item.preview)}»</span><span class="today-note">${escapeHtml(relativeDay(moscowDate(item.occurredAt)))}</span>`,
      `<button class="secondary-button" type="button" data-answer-message="${item.studentId}:${item.subjectType}:${item.subjectId}">Ответить</button>`)));
    if (!rows.length) rows.push('<p class="detail-empty today-empty">Всё проверено, новых сообщений нет.</p>');
    if (tests.length) {
      const note = low ? `${low === 1 ? "У одного ученика" : `У ${low} учеников`} ниже ${LOW_SCORE}%. Отвечать не нужно` : "Отвечать не нужно";
      rows.push(`<div class="today-row is-quiet"><div><span class="today-tests">Новые результаты тестов: ${tests.length}</span><span class="today-note">${note}</span></div>
        <button class="text-button" type="button" data-show-new-tests>Посмотреть</button></div>`);
    }
    target.innerHTML = rows.join("");
  }

  function renderTodayPlan() {
    const lessonsHost = document.querySelector("[data-today-lessons]");
    const overdueHost = document.querySelector("[data-today-overdue]");
    if (!today) {
      lessonsHost.innerHTML = overdueHost.innerHTML = '<p class="detail-empty today-empty">Загружаем…</p>';
      return;
    }
    lessonsHost.innerHTML = today.lessons.length ? today.lessons.map((item) => todayRow(item.studentName,
      `<span>${escapeHtml(topicLine(item.topicId))}${item.lessonPart ? `, занятие ${item.lessonPart}` : ""}</span>${item.note ? `<span class="today-note">Заметка: ${escapeHtml(item.note)}</span>` : ""}`,
      `<button class="secondary-button" type="button" data-open-card="${item.studentId}">Карточка</button>`, topicSticker(item.topicId))).join("")
      : '<p class="detail-empty today-empty">Сегодня занятий нет.</p>';
    const shown = showAllOverdue ? today.overdue : today.overdue.slice(0, 5);
    overdueHost.innerHTML = shown.length ? shown.map((item, index) => {
      const what = item.eventType === "test_deadline" ? "Тест" : "Вторая часть";
      const topic = courseTopics.find((entry) => entry.id === item.topicId);
      const more = item.count > 1 ? `<span class="today-note">Всего не сдано в срок: ${item.count}</span>` : "";
      return todayRow(item.studentName, `<span>${what} по теме ${topic?.lesson ?? "—"}, срок был ${relativeDay(item.date)}</span>${more}`,
        `<button class="secondary-button" type="button" data-write-overdue="${index}">Написать</button>`);
    }).join("") + (shown.length < today.overdue.length
      ? `<button class="text-button" type="button" data-show-overdue>Показать всех: ${today.overdue.length}</button>` : "")
      : '<p class="detail-empty today-empty">Никто не просрочил.</p>';
  }

  function renderToday() {
    const date = dayMonth(todayMoscow(), { weekday: "long" });
    document.querySelector("[data-today-title]").textContent = date.charAt(0).toLocaleUpperCase("ru") + date.slice(1);
    const summary = document.querySelector("[data-today-summary]");
    const badge = document.querySelector("[data-today-count]");
    renderTodayPlan();
    if (!workQueueLoaded || !inboxLoaded || !courseTopics.length) {
      document.querySelector("[data-today-waiting]").innerHTML = '<p class="detail-empty today-empty">Загружаем…</p>';
      return;
    }
    const works = waitingWorks();
    const messages = inboxItems.filter((item) => item.kind === "message");
    const exams = adminExams.waiting();
    const count = works.length + exams.length + messages.length;
    const parts = [count ? `${count} ${plural(count, "дело ждёт", "дела ждут", "дел ждут")} вас` : "Всё разобрано"];
    if (today) {
      const lessons = today.lessons.length;
      parts.push(lessons ? `${lessons} ${plural(lessons, "занятие", "занятия", "занятий")} сегодня` : "занятий сегодня нет");
    }
    summary.textContent = parts.join(", ");
    badge.textContent = String(count);
    badge.hidden = !count;
    renderTodayHero(works, exams, count);
    renderTodayWaiting(works, exams, messages);
  }

  async function reloadToday() {
    today = await api("/today");
    renderToday();
  }

  async function refreshHome() {
    todayLoadedAt = Date.now();
    todayMessage.textContent = "";
    const results = await Promise.allSettled([reloadInbox(), reloadHomeworkQueue(), reloadToday(), adminExams.reload().then(renderToday)]);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) todayMessage.textContent = failure.reason.message;
  }

  function findWork(type, id) {
    return [...homeworkSubmissions, ...submissions, ...(activeStudentDetails?.works || []), ...mockSubmissions]
      .filter((item) => item.type === type && item.id === id)
      .sort((left, right) => right.fileRevision - left.fileRevision || new Date(right.updatedAt) - new Date(left.updatedAt))[0];
  }

  // Works that still belong to the list the review was opened from.
  function reviewQueueKeys() {
    if (reviewReturn === "home") return waitingWorks().map((work) => `${work.type}:${work.id}`);
    return reviewReturn === "homework" ? visibleWorkKeys : [];
  }

  function openWorkReview(type, id) {
    const work = findWork(type, id);
    if (!work) return;
    activeWorkReview = work;
    if (activePanel !== "review") {
      reviewReturn = activePanel;
      reviewTrigger = document.activeElement;
      const keys = reviewQueueKeys();
      const index = keys.indexOf(`${type}:${id}`);
      remainingReviewKeys = index === -1 ? [] : keys.slice(index + 1);
      reviewTotal = index === -1 ? 0 : keys.length;
    }
    reviewFiles = [];
    openedWork?.destroy();
    document.querySelector("[data-review-return]").textContent = {
      home: "Сегодня", homework: "Работы учеников", inbox: "Входящие", messages: "Сообщения",
    }[reviewReturn] || work.studentName;
    document.querySelector("[data-work-review-title]").textContent = work.studentName;
    document.querySelector("[data-work-review-subtitle]").textContent = `${workLine(work)}. Отправлена ${dayMonth(moscowDate(submittedDate(work)))}${work.fileRevision > 1 ? `, версия ${work.fileRevision}` : ""}`;
    document.querySelector("[data-work-review-position]").textContent = reviewTotal > 1
      ? `Работа ${reviewTotal - remainingReviewKeys.length} из ${reviewTotal}` : "";
    workReviewBody.innerHTML = `<div class="work-review-grid"><section class="admin-surface review-area" aria-label="Работа ученика">
        ${work.studentComment ? `<p class="submission-note"><strong>Комментарий ученика:</strong> ${escapeHtml(work.studentComment)}</p>` : ""}
        <div data-work-stage></div>
      </section><section class="admin-surface review-area"><div class="review-form-heading"><h2>Ваша проверка</h2><div data-current-work-status>${workStatus(work)}</div></div>${workReviewMarkup(work)}
        <div class="review-extra">
          <button class="text-button" type="button" data-open-work-conversation="${work.type}:${work.id}">Переписка по работе</button>
          ${work.type === "homework" ? `<details class="review-history-block"><summary>Прошлые оценки</summary><div data-review-history>${reviewHistoryMarkup(work)}</div></details>` : ""}
        </div>
      </section></div>`;
    workReviewMessage.textContent = "";
    workReviewMessage.classList.remove("is-saved");
    workReviewBody.querySelector("[data-review-message-slot]").append(workReviewMessage);
    activatePanel("review");
    openedWork = workViewer.mount(workReviewBody.querySelector("[data-work-stage]"), submissionFiles(work)
      .map((file) => ({ ...file, fileName: feedbackRenderer.displayFilename(file.fileName) })));
    void loadSentDocuments(work);
    workReviewPanel.querySelector("[data-close-work-review]").focus({ preventScroll: true });
  }

  function renderTestInboxItem(item) {
    const score = item.score === null
      ? "Без автоматического балла"
      : `${item.score} / ${item.maxScore} · ${Math.round(item.percentage)}%`;
    return `<article class="unified-inbox-card unified-inbox-compact" data-inbox-item="${escapeHtml(item.id)}">
      <div class="unified-inbox-copy"><p class="submission-kind">${escapeHtml(item.label)}</p><h2>${escapeHtml(item.studentName)}</h2><p>${escapeHtml(item.sectionTitle || "Тест")} · ${escapeHtml(item.title)}</p><strong class="inbox-score">${escapeHtml(score)}</strong><span>${dateTime(item.occurredAt)} · попытка №${item.attemptNumber}</span>${item.unreadMessageCount ? `<span class="conversation-unread">Непрочитанных сообщений: ${item.unreadMessageCount}</span>` : ""}</div>
      <button class="action-button" type="button" data-open-inbox-attempt="${item.studentId}:${item.attemptId}">Посмотреть ответы</button>
    </article>`;
  }

  function renderMessageInboxItem(item) {
    const subject = item.title ? `${conversationKind(item.subjectType)} · ${item.title}` : conversationKind(item.subjectType);
    return `<article class="unified-inbox-card unified-inbox-compact" data-inbox-item="${escapeHtml(item.id)}">
      <div class="unified-inbox-copy"><p class="submission-kind">${escapeHtml(item.label)}</p><h2>${escapeHtml(item.studentName)}</h2><p>${escapeHtml(subject)}</p><span>${dateTime(item.occurredAt)}${item.unreadCount > 1 ? ` · сообщений: ${item.unreadCount}` : ""}</span><blockquote>${escapeHtml(item.preview)}</blockquote>${item.attachmentFilename ? `<span class="conversation-inbox-file">Файл: ${escapeHtml(feedbackRenderer.displayFilename(item.attachmentFilename))}</span>` : ""}</div>
      <button class="action-button" type="button" data-open-inbox-conversation="${item.subjectType}:${item.subjectId}:${item.studentId}">Открыть</button>
    </article>`;
  }

  function renderInbox() {
    const filtered = inboxItems.filter((item) => activeInboxKind === "all" || item.kind === activeInboxKind);
    renderInboxSummary();
    inboxState.hidden = Boolean(filtered.length);
    inboxState.textContent = inboxItems.length ? "В этой категории новых действий нет." : "Новых действий пока нет.";
    inboxList.innerHTML = filtered.map((item) => {
      if (item.kind === "test") return renderTestInboxItem(item);
      if (item.kind === "work") return renderWorkInboxItem(item);
      return renderMessageInboxItem(item);
    }).join("");
    renderThreads();
    renderToday();
  }

  function renderThreads() {
    for (const thread of conversationThreads.values()) thread.unreadCount = 0;
    for (const item of inboxItems) {
      if (item.kind !== "message") continue;
      conversationThreads.set(`${item.subjectType}:${item.subjectId}`, { ...item });
    }
    const activeKey = activeConversation?.inline ? `${activeConversation.type}:${activeConversation.id}` : null;
    const threads = [...conversationThreads.entries()].sort((left, right) => new Date(right[1].occurredAt) - new Date(left[1].occurredAt));
    threadList.innerHTML = threads.length
      ? threads.map(([key, item]) => `<button class="thread-row" type="button" data-open-thread="${key}" aria-pressed="${key === activeKey}">${avatar(item.studentName)}
        <span class="thread-copy"><strong>${escapeHtml(item.studentName)}</strong><small>${escapeHtml(item.title || conversationKind(item.subjectType))}</small><span>${escapeHtml(item.preview || "Переписка по работе")}</span></span>
        <span class="thread-meta">${shortDate(item.occurredAt)}${item.unreadCount ? '<span class="unread-dot" aria-label="Есть непрочитанные сообщения"></span>' : ""}</span></button>`).join("")
      : `<p class="table-state">${inboxLoaded ? "Новых сообщений пока нет." : "Загружаем сообщения…"}</p>`;
  }

  function activationNote(student) {
    if (student.status !== "pending_activation") return "";
    if (student.activationLinkStatus === "valid" && student.activationExpiresAt) return `<span class="activation-expiry">Ссылка действует до ${dateTime(student.activationExpiresAt)}</span>`;
    if (student.activationLinkStatus === "expired") return `<span class="activation-expiry is-expired">Срок ссылки истёк</span>`;
    return `<span class="activation-expiry">Нужна новая ссылка активации</span>`;
  }

  function renderStudents() {
    const query = studentSearch.value.trim().toLocaleLowerCase("ru");
    const status = document.querySelector("[data-student-status]").value;
    const visible = students.filter((student) => student.status !== "archived"
      && (!status || student.status === status)
      && `${student.name} ${student.login}`.toLocaleLowerCase("ru").includes(query));
    const active = students.filter((student) => student.status === "active").length;
    document.querySelector("[data-students-summary]").textContent = active ? `${active} ${plural(active, "активный", "активных", "активных")}` : "";
    if (!visible.length) {
      studentList.innerHTML = "";
      tableState.hidden = false;
      tableState.textContent = query ? "Ученики по этому запросу не найдены." : "Учеников пока нет";
      return;
    }
    tableState.hidden = true;
    studentList.innerHTML = visible.map((student) => `
      <tr>
        <td data-label="Ученик"><span class="name-cell">${avatar(student.name)}<span><button class="table-open student-name" type="button" data-open-student="${student.id}">${escapeHtml(student.name)}</button><span class="student-login">${escapeHtml(student.login)}</span></span></span></td>
        <td data-label="Статус"><span class="status status-${student.status}">${statusNames[student.status] || escapeHtml(student.status)}</span></td>
        <td data-label="Прогресс" data-student-progress="${student.id}">${progressMarkup(student.id)}</td>
        <td data-label="Ждут проверки"><span class="count-tile${Number(student.waitingReviewCount) ? " is-waiting" : ""}">${student.waitingReviewCount}</span></td>
        <td data-label="Последний вход">${shortDate(student.lastLoginAt)}</td>
      </tr>`).join("");
  }

  function progressMarkup(id) {
    const percent = progressByStudent.get(id);
    if (!Number.isFinite(percent)) return progressByStudent.has(id) ? "—" : '<span class="secondary-copy" aria-label="Загружаем прогресс">…</span>';
    return `<span class="student-progress-meter"><progress value="${percent}" max="100" aria-label="Общий результат по курсу"></progress><strong>${reviewPercent(percent)}</strong></span>`;
  }

  async function loadStudentProgress() {
    const run = ++progressRun;
    const pending = students.filter((student) => student.status !== "archived" && !progressByStudent.has(student.id));
    for (let index = 0; index < pending.length && run === progressRun && activePanel === "students"; index += 4) {
      await Promise.all(pending.slice(index, index + 4).map(async (student) => {
        try {
          const payload = await api(`/students/${student.id}/progress-hub`);
          progressByStudent.set(student.id, payload.overview?.overallPercent);
        } catch {
          const cell = studentList.querySelector(`[data-student-progress="${student.id}"]`);
          if (cell) cell.textContent = "—";
          return;
        }
        const cell = studentList.querySelector(`[data-student-progress="${student.id}"]`);
        if (cell) cell.innerHTML = progressMarkup(student.id);
      }));
    }
  }

  function accountActions(student) {
    if (student.status === "archived") return "";
    const link = student.status === "pending_activation"
      ? `<button class="action-button" type="button" data-account-action="activation" data-id="${student.id}">Новая ссылка активации</button>`
      : student.status === "active"
        ? `<button class="action-button" type="button" data-account-action="reset" data-id="${student.id}">Смена пароля</button>` : "";
    const access = student.status === "blocked"
      ? `<button class="action-button" type="button" data-account-action="unblock" data-id="${student.id}">Разблокировать</button>`
      : `<button class="action-button" type="button" data-account-action="block" data-id="${student.id}">Заблокировать</button>`;
    return `<button class="action-button" type="button" data-account-action="edit" data-id="${student.id}">Изменить</button>${link}${access}<button class="action-button danger" type="button" data-account-action="archive" data-id="${student.id}">В архив</button>`;
  }

  function renderSettings() {
    const visible = students.filter((student) => student.status !== "archived");
    settingsState.hidden = Boolean(visible.length);
    settingsState.textContent = "Аккаунтов пока нет";
    settingsList.innerHTML = visible.map((student) => `
      <article class="settings-row"><div><span class="student-name">${escapeHtml(student.name)}</span><span class="student-login">${escapeHtml(student.login)}</span>${activationNote(student)}</div><div><span class="status status-${student.status}">${statusNames[student.status] || escapeHtml(student.status)}</span></div><div class="settings-actions">${accountActions(student)}</div></article>`).join("");
  }

  function detailWorks(works) {
    if (!works.length) return `<p class="detail-empty">Работ пока нет.</p>`;
    return `<div class="detail-list">${works.map((work) => {
      const title = escapeHtml(work.type === "mock" ? work.mock?.title || work.mockId : topicName(work.topicId));
      const key = `${work.type}:${work.id}`;
      const status = submissionStatusNames[work.status] || escapeHtml(work.status);
      const score = work.reviewScorePercent == null ? "" : ` · ${work.reviewScorePercent}%`;
      return `<div class="detail-line detail-work-row"><div><strong>${title}</strong><span class="secondary-copy">${status} · версия ${work.fileRevision}${score}</span></div>
        <div class="work-row-actions">${homeworkDownloadsMarkup(work)}${workReviewButton(work)}<button class="action-button" type="button" data-open-work-conversation="${key}">Переписка</button></div></div>`;
    }).join("")}</div>`;
  }

  function reviewPercent(value) {
    return Number.isFinite(value) ? `${scoreNumber.format(value)}%` : "—";
  }

  function reviewResult(label, score, description, threshold) {
    const low = Number.isFinite(score) && score < threshold;
    return `<div class="topic-review-result"><dt>${label}</dt><dd${low ? ' class="is-low"' : ""}>${reviewPercent(score)}</dd>${description ? `<dd class="topic-review-result-note">${description}</dd>` : ""}</div>`;
  }

  function renderStudentReviewTopics() {
    const { student, tests, works, progressHub } = activeStudentDetails;
    const target = studentDetail.querySelector("[data-student-review-list]");
    const available = progressHub?.overview?.topicProgress || [];
    const filters = studentReviewFilters.get(student.id);
    const ranked = rankTopicsForReview(available, filters);
    const activeTopics = new Set((progressHub?.recommendations || [])
      .filter((item) => item.status === "active" && item.entityType === "topic").map((item) => item.entityKey));
    const toggle = studentDetail.querySelector("[data-review-show-all]");
    toggle.hidden = ranked.length <= 5;
    toggle.textContent = filters.showAll ? "Показать первые 5" : `Показать все (${ranked.length})`;
    toggle.setAttribute("aria-expanded", String(filters.showAll));
    if (!ranked.length) {
      const testAvailable = available.some((topic) => Number.isFinite(topic.testPercent));
      const homeworkAvailable = available.some((topic) => Number.isFinite(topic.homeworkScorePercent));
      const hasResults = filters.part === "test" ? testAvailable
        : filters.part === "homework" ? homeworkAvailable : testAvailable || homeworkAvailable;
      target.innerHTML = `<p class="detail-empty">${hasResults
        ? `Результатов ниже ${filters.threshold}% пока нет.` : "Для выбранных частей пока нет оценённых работ."}</p>`;
      return;
    }
    target.innerHTML = (filters.showAll ? ranked : ranked.slice(0, 5)).map(({ topic }) => {
      const attempt = tests.find((item) => item.topicId === topic.topicId && item.percentage != null);
      const work = works.find((item) => item.type === "homework" && item.topicId === topic.topicId);
      const awaiting = work?.status === "submitted" || work?.status === "in_review";
      const olderGrade = topic.homeworkRevision != null && topic.homeworkScoredRevision != null
        && topic.homeworkRevision !== topic.homeworkScoredRevision;
      const homeworkNote = olderGrade ? (awaiting ? "Новая версия на проверке" : "Оценка прошлой версии")
        : topic.homeworkScorePercent == null ? (awaiting ? "На проверке" : work || topic.homeworkSubmitted ? "Без оценки" : "Не сдано") : "";
      const testNote = topic.testPercent == null ? (topic.testCompleted ? "Без оценки" : "Не сдан") : "";
      const assigned = activeTopics.has(topic.topicId);
      return `<article class="topic-review-row">
        <h4>${escapeHtml(topicName(topic.topicId))}</h4>
        <dl class="topic-review-results">${reviewResult("Тест", topic.testPercent, testNote, filters.threshold)}
          ${reviewResult("Вторая часть", topic.homeworkScorePercent, homeworkNote, filters.threshold)}</dl>
        <div class="topic-review-actions">
          ${attempt ? `<button class="action-button" type="button" data-open-attempt="${escapeHtml(attempt.id)}">Посмотреть тест</button>` : ""}
          ${work ? `<button class="action-button" type="button" data-open-work-review="homework:${escapeHtml(work.id)}">Открыть ДЗ</button>` : ""}
          ${assigned ? '<span class="topic-review-assigned">Уже рекомендовано</span>'
        : `<button class="action-button topic-review-prepare" type="button" data-prepare-topic-review="${escapeHtml(topic.topicId)}">Подготовить рекомендацию</button>`}
        </div>
      </article>`;
    }).join("");
  }

  function renderReviewRecommendations() {
    const recommendations = activeStudentDetails.progressHub?.recommendations || [];
    const target = studentDetail.querySelector("[data-review-recommendations]");
    target.innerHTML = recommendations.length ? recommendations.map((item) => `<p class="${item.status === "completed" ? "is-completed" : ""}">
      ${item.entityType === "topic" ? `<strong>${escapeHtml(topicName(item.entityKey))}</strong>` : ""}
      ${escapeHtml(item.body)}<span>${item.status === "completed" ? "Отмечено как выполненное" : "Отправлено ученику"}</span>
    </p>`).join("") : '<p class="detail-empty">Рекомендаций пока нет.</p>';
  }

  function renderStudentReviewPane(pane, student) {
    const filters = studentReviewFilters.get(student.id) || { part: "both", threshold: 70, showAll: false };
    studentReviewFilters.set(student.id, filters);
    pane.innerHTML = `<div class="student-review-grid">
      <section class="detail-block">
        <h3>Темы на разбор</h3>
        <p class="topic-review-description">Сначала темы с самым низким процентом по одной из частей. Берём последний оценённый тест и последнюю проверенную работу.</p>
        <div class="topic-review-filters">
          <label>Смотреть<select data-topic-review-part>
            <option value="both">Обе части</option><option value="test">Только тест</option><option value="homework">Только вторая часть</option>
          </select></label>
          <label>Результат ниже<select data-topic-review-threshold>
            ${[50, 60, 70, 80, 90].map((percent) => `<option value="${percent}">${percent}%</option>`).join("")}
          </select></label>
        </div>
        <div class="topic-review-list" id="student-review-topics" data-student-review-list aria-live="polite"></div>
        <button class="action-button topic-review-more" type="button" data-review-show-all aria-controls="student-review-topics" hidden></button>
      </section>
      <section class="detail-block topic-review-next">
        <h3>Рекомендации ученику</h3>
        <div class="admin-recommendation-form">
          <label>Тема<select data-recommendation-topic><option value="">Без привязки к теме</option>${courseTopics.map((topic) => `<option value="${escapeHtml(topic.id)}">${escapeHtml(topicName(topic.id))}</option>`).join("")}</select></label>
          <label>Что разобрать<textarea maxlength="4000" data-new-recommendation placeholder="Например, разобрать ошибки в заданиях 6 и 21"></textarea></label>
          <button class="primary-button" type="button" data-save-recommendation="${student.id}">Отправить ученику</button>
          <span class="form-message" data-recommendation-message role="status"></span>
        </div>
        <details class="topic-review-sent"><summary>Отправленные рекомендации</summary>
          <div class="admin-recommendation-list" data-review-recommendations></div>
        </details>
      </section>
    </div>`;
    pane.querySelector("[data-topic-review-part]").value = filters.part;
    pane.querySelector("[data-topic-review-threshold]").value = String(filters.threshold);
    renderStudentReviewTopics();
    renderReviewRecommendations();
  }

  function checklistSection(details) {
    const { id } = details.student;
    if (!checklistSections.has(id)) {
      const next = courseTopics.find((topic) => topic.id === details.studyPlan?.nextLesson?.topicId);
      checklistSections.set(id, next?.sectionId || courseTopics[0]?.sectionId || "all");
    }
    return checklistSections.get(id);
  }

  function updateChecklistTotals(details) {
    const { rows, counts } = buildTeacherChecklist(courseTopics, details);
    const select = studentDetail.querySelector("[data-checklist-section]");
    const sections = [...new Set(courseTopics.map((topic) => topic.sectionId))];
    const option = (value, label, items) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}, ${items.filter((row) => row.lesson).length} из ${items.length}</option>`;
    select.innerHTML = option("all", "Весь курс", rows)
      + sections.map((id) => option(id, sectionNames[id] || id, rows.filter((row) => row.topic.sectionId === id))).join("");
    select.value = checklistSection(details);
    studentDetail.querySelector("[data-checklist-counts]").textContent = `По всему курсу: занятия ${counts.lesson}, тесты ${counts.test}, вторые части ${counts.homework} из ${rows.length}.`;
  }

  function checklistScore(percent, label, attributes) {
    const low = Number.isFinite(percent) && percent < LOW_SCORE;
    const value = Number.isFinite(percent) ? `${Math.round(percent)}%` : "";
    const text = `<span aria-hidden="true">✓</span>${value}`;
    return attributes
      ? `<button class="checklist-score${low ? " is-low" : ""}" type="button" ${attributes} aria-label="${escapeHtml(`${label}${value ? `, ${value}` : ""}`)}">${text}</button>`
      : `<span class="checklist-score${low ? " is-low" : ""}">${text}<span class="sr-only">Сдано</span></span>`;
  }

  function checklistTest(row, details, progress) {
    const attempts = details.tests.filter((item) => item.topicId === row.topic.id);
    const attempt = attempts.find((item) => item.percentage !== null) || attempts[0];
    if (!row.test && !attempt) return '<span class="checklist-none">нет</span>';
    return checklistScore(progress?.testPercent, "Открыть ответы теста", attempt ? `data-open-attempt="${escapeHtml(attempt.id)}"` : "");
  }

  function checklistHomework(row, details, progress) {
    const work = details.works.find((item) => item.type === "homework" && item.topicId === row.topic.id);
    if (!work) return row.homework ? checklistScore(progress?.homeworkScorePercent, "", "") : '<span class="checklist-none">нет</span>';
    const attributes = `data-open-work-review="homework:${escapeHtml(work.id)}"`;
    if (isWaiting(work)) return `<button class="primary-button checklist-review" type="button" ${attributes}>Проверить</button>`;
    return checklistScore(progress?.homeworkScorePercent, "Открыть вторую часть", attributes)
      + (work.status === "needs_revision" ? '<span class="secondary-copy">исправляет</span>' : "");
  }

  function renderChecklist() {
    const details = activeStudentDetails;
    const section = checklistSection(details);
    const progress = new Map((details.progressHub?.overview?.topicProgress || []).map((item) => [item.topicId, item]));
    const currentTopic = details.studyPlan?.nextLesson?.topicId;
    updateChecklistTotals(details);
    studentDetail.querySelector("[data-checklist-sticker]").innerHTML = sectionSticker(section);
    studentDetail.querySelector("[data-checklist-rows]").innerHTML = buildTeacherChecklist(courseTopics, details).rows
      .filter((row) => section === "all" || row.topic.sectionId === section)
      .map((row) => {
        const { id, lesson, title } = row.topic;
        const busy = pendingLessonCheckmarks.has(`${details.student.id}:${id}`);
        const scores = progress.get(id);
        const low = [scores?.testPercent, scores?.homeworkScorePercent].some((value) => Number.isFinite(value) && value < LOW_SCORE);
        const tone = id === currentTopic ? " is-now" : low ? " is-low" : row.lesson && row.test && row.homework ? " is-done" : "";
        return `<tr${id === currentTopic ? ' class="is-current" aria-current="true"' : ""}>
          <th scope="row" id="checklist-topic-${id}"><span class="checklist-lesson-number${tone}">${lesson}</span><span>${escapeHtml(title)}</span></th>
          <td data-label="Занятие"><label class="checklist-lesson-toggle"><span class="sr-only" id="checklist-lesson-${id}">Занятие проведено</span><input type="checkbox" aria-labelledby="checklist-lesson-${id} checklist-topic-${id}" data-lesson-checkmark="${id}"${row.lesson ? " checked" : ""}${busy ? " disabled" : ""}></label></td>
          <td data-label="Тест">${checklistTest(row, details, progress.get(id))}</td>
          <td data-label="2 часть">${checklistHomework(row, details, progress.get(id))}</td>
        </tr>`;
      }).join("");
  }

  async function saveLessonCheckmark(input) {
    const details = activeStudentDetails;
    const { id } = details.student;
    const topicId = input.dataset.lessonCheckmark;
    const message = studentDetail.querySelector("[data-checklist-message]");
    const requested = input.checked;
    const key = `${id}:${topicId}`;
    if (pendingLessonCheckmarks.has(key)) return;
    pendingLessonCheckmarks.add(key);
    input.disabled = true;
    message.classList.remove("is-saved");
    message.textContent = "Сохраняем…";
    let completed = !requested;
    let failure = "";
    try {
      const result = await api(`/students/${id}/lesson-checklist/${encodeURIComponent(topicId)}`, {
        method: "PUT", body: JSON.stringify({ completed: requested }),
      });
      completed = result.completed;
    } catch (error) {
      failure = error.message;
    } finally {
      pendingLessonCheckmarks.delete(key);
    }
    const current = activeStudentDetails?.student.id === id ? activeStudentDetails : null;
    if (!current) return;
    if (!failure) {
      const lessons = new Set(current.completedLessonTopics);
      if (completed) lessons.add(topicId);
      else lessons.delete(topicId);
      current.completedLessonTopics = [...lessons];
      updateChecklistTotals(current);
    }
    const visibleInput = studentDetail.querySelector(`[data-lesson-checkmark="${CSS.escape(topicId)}"]`);
    if (visibleInput) {
      visibleInput.checked = completed;
      visibleInput.disabled = false;
      const visibleMessage = studentDetail.querySelector("[data-checklist-message]");
      visibleMessage.classList.toggle("is-saved", !failure);
      visibleMessage.textContent = failure || (completed ? "Занятие отмечено." : "Отметка снята.");
    }
  }

  async function saveStudentLessonNote(form) {
    const id = activeStudentDetails?.student.id;
    const field = form.elements.body;
    const button = form.querySelector("button[type='submit']");
    const status = form.querySelector("[data-next-lesson-note-message]");
    if (!id || button.disabled) return;
    button.disabled = true;
    field.readOnly = true;
    status.classList.remove("is-saved");
    status.textContent = "Сохраняем…";
    try {
      const { nextLessonNote } = await api(`/students/${id}/next-lesson-note`, {
        method: "PUT",
        body: JSON.stringify({ body: field.value.trim() }),
      });
      if (activeStudentDetails?.student.id === id) activeStudentDetails.nextLessonNote = nextLessonNote;
      field.defaultValue = nextLessonNote;
      field.value = nextLessonNote;
      status.classList.add("is-saved");
      status.textContent = nextLessonNote ? "Заметка сохранена." : "Заметка удалена.";
      refreshPlanViews();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      field.readOnly = false;
      button.disabled = field.value.trim() === field.defaultValue;
    }
  }

  // Test and second-part deadlines that have come, and how many of them are handed in.
  function assignedSummary({ studyPlan, progress }) {
    const now = todayMoscow();
    const done = new Map(progress.map((item) => [item.topicId, item]));
    const assigned = new Map();
    for (const event of studyPlan.events || []) {
      if (!["test_deadline", "homework_deadline"].includes(event.eventType)
        || !["scheduled", "completed"].includes(event.status) || event.scheduledDate > now) continue;
      const state = done.get(event.topicId);
      assigned.set(`${event.eventType}:${event.topicId}`, Boolean(event.eventType === "test_deadline"
        ? state?.testCompletedAt : state?.homeworkSubmittedAt));
    }
    return { total: assigned.size, done: [...assigned.values()].filter(Boolean).length };
  }

  function renderCardPlan() {
    const { studyPlan } = activeStudentDetails;
    const lesson = studyPlan.nextLesson;
    const { total, done } = assignedSummary(activeStudentDetails);
    studentDetail.querySelector("[data-card-summary]").textContent = !studyPlan.plan
      ? "Учебный план не настроен"
      : [lesson ? topicShort(lesson.topicId) : "Занятий впереди нет",
        total ? `Сдано ${done} из ${total} заданных` : "Пока ничего не задано"].join(". ");
    const mood = studentDetail.querySelector("[data-card-mood]");
    mood.hidden = !studyPlan.plan || !total;
    if (!mood.hidden) mood.src = `/assets/stickers/mood-${done >= total ? "happy" : done * 2 >= total ? "so-so" : "sad"}.png`;
    studentDetail.querySelector("[data-card-lesson-title]").textContent = lesson
      ? `Занятие ${lesson.scheduledDate === todayMoscow() ? "сегодня" : relativeDay(lesson.scheduledDate)}` : "Следующее занятие";
    studentDetail.querySelector("[data-card-lesson]").textContent = lesson
      ? `${topicLine(lesson.topicId)}${lesson.lessonPart ? `, занятие ${lesson.lessonPart}` : ""}` : "Пока не запланировано.";
  }

  function subjectLabel(type, id) {
    const { works, tests } = activeStudentDetails;
    if (type === "test_attempt") {
      const attempt = tests.find((item) => item.id === id);
      return attempt ? `${topicShort(attempt.topicId)}, тест` : "Тест";
    }
    const work = works.find((item) => item.type === type && item.id === id);
    if (type === "mock") return work ? workTitle(work) : "Пробник";
    return work ? `${topicShort(work.topicId)}, вторая часть` : "Вторая часть";
  }

  // A message always belongs to a work or a test. The latest attempt is enough for each test.
  function messageSubjects() {
    const { works, tests } = activeStudentDetails;
    const discussed = new Set(studentMessages.map((message) => `${message.subjectType}:${message.subjectId}`));
    const seenTests = new Set();
    const subjects = works.map((work) => ({ key: `${work.type}:${work.id}`, at: submittedDate(work) }));
    for (const attempt of tests) {
      const key = `test_attempt:${attempt.id}`;
      if (seenTests.has(attempt.testId) && !discussed.has(key)) continue;
      seenTests.add(attempt.testId);
      subjects.push({ key, at: attempt.submittedAt });
    }
    const known = new Set(subjects.map((item) => item.key));
    for (const key of discussed) if (!known.has(key)) subjects.push({ key, at: 0 });
    return subjects.sort((left, right) => new Date(right.at) - new Date(left.at)).map((item) => item.key);
  }

  function renderStudentMessages() {
    const history = studentDetail.querySelector("[data-student-messages]");
    const form = studentDetail.querySelector("[data-student-message-form]");
    const lastUnread = new Map();
    for (const message of studentMessages) {
      if (message.unread) lastUnread.set(`${message.subjectType}:${message.subjectId}`, message.id);
    }
    history.innerHTML = studentMessages.length ? studentMessages.map((message) => {
      const key = `${message.subjectType}:${message.subjectId}`;
      return `<article class="conversation-message ${message.sender === "teacher" ? "is-teacher" : "is-student"}">
        ${message.text ? (message.sender === "teacher" ? `<div class="feedback-markdown">${feedbackRenderer.formatFeedbackMarkdown(message.text)}</div>` : `<p>${escapeHtml(message.text)}</p>`) : ""}
        ${(message.attachments || []).map(conversationAttachmentMarkup).join("")}
        <small>${message.sender === "teacher" ? "Вы" : escapeHtml(activeStudentDetails.student.firstName || message.author || "Ученик")}, ${dateTime(message.createdAt)}. ${escapeHtml(subjectLabel(message.subjectType, message.subjectId))}</small>
        ${lastUnread.get(key) === message.id ? `<button class="text-button" type="button" data-mark-read="${key}">Ответ не нужен</button>` : ""}
      </article>`;
    }).join("") : '<p class="detail-empty">Сообщений пока нет.</p>';
    history.scrollTop = history.scrollHeight;
    const subjects = messageSubjects();
    form.hidden = !subjects.length;
    studentDetail.querySelector("[data-no-subjects]").hidden = Boolean(subjects.length);
    if (!subjects.length) return;
    const latest = studentMessages.at(-1);
    if (!subjects.includes(messageSubject)) messageSubject = latest ? `${latest.subjectType}:${latest.subjectId}` : subjects[0];
    const select = form.elements.subject;
    select.innerHTML = subjects.map((key) => `<option value="${key}">${escapeHtml(subjectLabel(...key.split(":")))}</option>`).join("");
    select.value = messageSubject;
  }

  async function sendStudentMessage(form) {
    const status = form.querySelector("[data-inline-message]");
    const button = form.querySelector('button[type="submit"]');
    const body = form.elements.body.value.trim();
    const file = form.elements.attachment.files[0] || null;
    if (button.disabled) return;
    status.classList.remove("is-saved");
    if (!body && !file) { status.textContent = "Добавьте текст или файл."; return; }
    button.disabled = true;
    status.textContent = "Отправляем…";
    const [type, id] = form.elements.subject.value.split(":");
    try {
      await sendConversationMessage(type, id, body, file);
      form.elements.body.value = "";
      resetConversationAttachment(form);
      status.classList.add("is-saved");
      status.textContent = "Отправлено.";
      await Promise.allSettled([form.isConnected ? reloadStudentMessages() : null, reloadInbox()]);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function reloadStudentMessages() {
    const details = activeStudentDetails;
    const { messages } = await api(`/students/${details.student.id}/messages`);
    if (details !== activeStudentDetails) return;
    studentMessages = messages;
    renderStudentMessages();
  }

  function renderStudentDetail(payload) {
    activeStudentDetails = payload;
    const { student } = payload;
    studentMessages = payload.messages || [];
    studentBrowse.hidden = true;
    studentDetail.hidden = false;
    const status = student.status === "active" ? "" : `<span class="status status-${student.status}">${statusNames[student.status] || escapeHtml(student.status)}</span>`;
    studentDetail.innerHTML = `
      ${studentBackLink()}
      <div class="section-heading panel-hero card-heading">
        <div><h1>${escapeHtml(student.name)}</h1><p><span data-card-summary></span> ${status}</p>
        <div class="card-actions">
          <button class="secondary-button" type="button" data-open-study-plan="${student.id}">Учебный план</button>
          <details class="row-menu"><summary class="secondary-button">Аккаунт</summary><div class="action-menu"><p>Логин: ${escapeHtml(student.login)}</p>${accountActions(student)}</div></details>
        </div></div>
        <img class="hero-sticker is-mood" data-card-mood alt="" hidden>
      </div>
      <p class="admin-message" data-card-message role="status"></p>
      <div class="card-grid">
        <section class="admin-surface today-card card-checklist" aria-labelledby="card-checklist-title">
          <div class="card-checklist-heading"><h2 id="card-checklist-title"><span data-checklist-sticker></span>Чек-лист</h2><select data-checklist-section aria-label="Раздел курса"></select></div>
          <table class="checklist-table">
            <thead><tr><th scope="col">Тема</th><th scope="col">Занятие</th><th scope="col">Тест</th><th scope="col">2 часть</th></tr></thead>
            <tbody data-checklist-rows></tbody>
          </table>
          <p class="form-message" data-checklist-message role="status"></p>
          <p class="checklist-help">Занятие отмечаете вы, остальное отмечается само. Красным: ниже ${LOW_SCORE}%. Нажмите на процент, чтобы открыть тест или работу.</p>
          <p class="checklist-help" data-checklist-counts></p>
        </section>
        <div class="today-side">
          <section class="admin-surface today-card" aria-labelledby="card-lesson-title">
            <h2 id="card-lesson-title" data-card-lesson-title></h2>
            <p data-card-lesson></p>
            <form class="student-lesson-note" data-next-lesson-note-form>
              <label for="next-lesson-note">Заметка для вас</label>
              <textarea id="next-lesson-note" name="body" rows="2" maxlength="500" placeholder="Например, разобрать задание 18">${escapeHtml(payload.nextLessonNote)}</textarea>
              <button class="secondary-button" type="submit" disabled>Сохранить заметку</button>
              <p class="form-message" data-next-lesson-note-message role="status"></p>
            </form>
          </section>
          <section class="admin-surface today-card" aria-labelledby="card-messages-title">
            <h2 id="card-messages-title">Переписка</h2>
            <div class="conversation-history card-messages" data-student-messages></div>
            <p class="detail-empty" data-no-subjects hidden>Написать можно, когда ученик сдаст первый тест или работу. Пока можно отправить рекомендацию: откройте «Темы и рекомендации» ниже.</p>
            <form class="card-message-form" data-student-message-form>
              <label>О чём<select name="subject"></select></label>
              <label class="sr-only" for="student-message-text">Сообщение ученику</label>
              <textarea id="student-message-text" name="body" rows="2" maxlength="6000" placeholder="Написать ученику"></textarea>
              ${conversationAttachmentPickerMarkup("student-message-file")}
              <button class="primary-button" type="submit">Отправить</button>
              <p class="form-message" data-inline-message role="status"></p>
            </form>
          </section>
        </div>
      </div>
      <section class="card-more" aria-labelledby="card-more-title">
        <h2 id="card-more-title">Подробнее</h2>
        <nav class="student-card-tabs" aria-label="Подробности об ученике"><button type="button" data-student-tab="review">Темы и рекомендации</button><button type="button" data-student-tab="tests">Попытки тестов</button><button type="button" data-student-tab="works">Все работы</button><button type="button" data-student-tab="exams">Пробники онлайн</button><button type="button" data-student-tab="overview">Итоги</button></nav>
        <div data-student-pane></div>
      </section>`;
    renderCardPlan();
    renderChecklist();
    renderStudentMessages();
    renderStudentPane(activeStudentTab);
    if (payload.messagesError) studentDetail.querySelector("[data-student-messages]").innerHTML = `<p class="detail-empty">${escapeHtml(payload.messagesError)}</p>`;
  }

  function studentBackLink() {
    const label = { home: "Сегодня", schedule: "Расписание", inbox: "Входящие" }[studentReturn] || "Ученики";
    return `<button class="back-link" type="button" data-close-student>${icon("arrow-left")}${label}</button>`;
  }

  // Prepares a message in the open card. Nothing is sent until the teacher presses the button.
  function composeMessage({ subject = null, text = "", topicId = "" } = {}) {
    if (!activeStudentDetails) return;
    const form = studentDetail.querySelector("[data-student-message-form]");
    if (form.hidden) {
      renderStudentPane("review");
      studentDetail.querySelector("[data-recommendation-topic]").value = topicId;
      const field = studentDetail.querySelector("[data-new-recommendation]");
      field.value = text;
      field.focus();
      field.scrollIntoView({ block: "center" });
      return;
    }
    if (subject && [...form.elements.subject.options].some((option) => option.value === subject)) {
      messageSubject = subject;
      form.elements.subject.value = subject;
    }
    if (text) form.elements.body.value = text;
    form.elements.body.focus({ preventScroll: true });
    form.scrollIntoView({ block: "center" });
  }

  async function openCard(id, from, compose = null) {
    studentReturn = from;
    activeStudentTab = null;
    messageSubject = null;
    studentBrowse.hidden = true;
    activatePanel("students");
    if (await openStudent(id) && compose) composeMessage(compose);
  }

  function renderStudentPane(name) {
    if (!activeStudentDetails) return;
    activeStudentTab = name || null;
    studentDetail.querySelectorAll("[data-student-tab]").forEach((button) => {
      const active = button.dataset.studentTab === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-expanded", String(active));
    });
    if (!name) {
      studentDetail.querySelector("[data-student-pane]").replaceChildren();
      return;
    }
    const { student, studyPlan, works, tests, progressHub = {} } = activeStudentDetails;
    const pane = studentDetail.querySelector("[data-student-pane]");
    if (name === "review") {
      renderStudentReviewPane(pane, student);
      return;
    }
    if (name === "exams") {
      void adminExams.renderStudent(pane, student.id, (id) => adminExams.openReview(id, "students", () => {
        renderStudentPane("exams");
        studentDetail.querySelector("[data-student-tab='exams']").focus();
      }));
      return;
    }
    if (name === "overview") {
      const waiting = works.filter((item) => ["submitted", "in_review"].includes(item.status)).length;
      const recent = [
        ...tests.map((item) => ({ at: item.submittedAt, text: `Тест · ${item.title}` })),
        ...works.map((item) => ({ at: item.updatedAt, text: item.type === "mock" ? `Пробник · ${item.mock?.title || item.mockId}` : `Вторая часть · ${topicName(item.topicId)}` })),
      ].sort((left, right) => new Date(right.at) - new Date(left.at)).slice(0, 4);
      const overview = progressHub.overview || {};
      pane.innerHTML = `<div class="student-detail-grid"><section class="detail-block"><h3>Прогресс</h3><p><strong>${reviewPercent(overview.overallPercent)}</strong> общий результат</p><p><strong>${reviewPercent(overview.firstPartAverage)}</strong> первая часть</p><p><strong>${reviewPercent(overview.secondPartAverage)}</strong> вторая часть</p><p><strong>${overview.activeErrors ?? 0}</strong> активных ошибок</p><p><strong>${waiting}</strong> работ ждут проверки</p></section><section class="detail-block"><h3>Сейчас в плане</h3><p><strong>${studyPlan.nextLesson ? escapeHtml(topicName(studyPlan.nextLesson.topicId)) : "Тема не определена"}</strong></p><p>Следующее занятие: ${studyPlan.nextLesson ? dateOnly(studyPlan.nextLesson.scheduledDate) : "не запланировано"}</p></section><section class="detail-block detail-block-wide"><h3>Последние действия</h3>${recent.length ? `<div class="detail-list">${recent.map((item) => `<div class="detail-line"><strong>${escapeHtml(item.text)}</strong><span class="secondary-copy">${dateTime(item.at)}</span></div>`).join("")}</div>` : `<p class="detail-empty">Действий пока нет.</p>`}</section></div>`;
      return;
    }
    if (name === "works") {
      pane.innerHTML = `<section class="detail-block"><h3>Отправленные работы</h3>${detailWorks(works)}</section>`;
      return;
    }
    const sections = [...new Set(tests.map((attempt) => attempt.sectionId).filter(Boolean))];
    pane.innerHTML = `<section class="detail-block student-tests"><div class="student-tests-heading"><h3>Попытки тестов</h3><div class="student-test-filters"><label>Раздел<select data-attempt-filter="section"><option value="">Все разделы</option>${sections.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(sectionNames[id] || id)}</option>`).join("")}</select></label><label>Тема<select data-attempt-filter="topic"><option value="">Все темы</option>${[...new Map(tests.map((attempt) => [attempt.topicId, attempt.title])).entries()].map(([id, title]) => `<option value="${escapeHtml(id)}">${escapeHtml(title)}</option>`).join("")}</select></label></div></div><div data-attempt-list></div></section>`;
    renderAttemptList();
  }

  function renderAttemptList() {
    const target = studentDetail.querySelector("[data-attempt-list]");
    if (!target || !activeStudentDetails) return;
    const section = studentDetail.querySelector("[data-attempt-filter='section']")?.value || "";
    const topic = studentDetail.querySelector("[data-attempt-filter='topic']")?.value || "";
    const attempts = activeStudentDetails.tests.filter((item) => (!section || item.sectionId === section) && (!topic || item.topicId === topic));
    target.innerHTML = attempts.length ? `<div class="attempt-list">${attempts.map((attempt) => `<article class="attempt-row"><div><strong>${escapeHtml(attempt.title)}</strong><span class="secondary-copy">${escapeHtml(topicName(attempt.topicId))}</span><span class="secondary-copy">${dateTime(attempt.submittedAt)} · попытка №${attempt.attemptNumber}</span></div><strong>${attempt.score === null ? "Без автоматического балла" : `${attempt.score} / ${attempt.maxScore} · ${Math.round(attempt.percentage)}%`}</strong><button class="action-button" type="button" data-open-attempt="${attempt.id}">Посмотреть ответы</button></article>`).join("")}</div>` : `<p class="detail-empty">По выбранным фильтрам попыток нет.</p>`;
  }

  function conversationMarkup(conversation) {
    const messages = conversation?.messages || [];
    if (!messages.length) return '<p class="detail-empty">Сообщений пока нет.</p>';
    return messages.map((message) => `<article class="conversation-message ${message.sender === "teacher" ? "is-teacher" : "is-student"}">
      <header><strong>${message.sender === "teacher" ? "Вы" : escapeHtml(message.author || "Ученик")}</strong><time>${dateTime(message.createdAt)}</time></header>
      ${message.text ? (message.sender === "teacher" ? `<div class="feedback-markdown">${feedbackRenderer.formatFeedbackMarkdown(message.text)}</div>` : `<p>${escapeHtml(message.text)}</p>`) : ""}
      ${(message.attachments || []).map(conversationAttachmentMarkup).join("")}
    </article>`).join("");
  }

  function conversationContext(type, id) {
    const submission = findWork(type, String(id));
    if (!submission) {
      const thread = conversationThreads.get(`${type}:${id}`);
      return `<strong>${escapeHtml(thread?.title || conversationKind(type))}</strong>`;
    }
    const title = type === "mock" ? (submission.mock?.title || submission.mockId) : topicName(submission.topicId);
    const files = submissionFiles(submission);
    const fileLabel = files.length > 1
      ? `Файлов: ${files.length}`
      : feedbackRenderer.displayFilename(files[0]?.fileName || "Файл не загружен");
    return `<strong>${escapeHtml(title)}</strong><br>${escapeHtml(fileLabel)} · ${submissionStatusNames[submission.status] || escapeHtml(submission.status)}`;
  }

  async function reloadInbox() {
    const payload = await api("/inbox");
    inboxItems = payload.items || [];
    submissions = payload.submissions || [];
    inboxCounts = payload.counts || {};
    inboxLoaded = true;
    renderInbox();
  }

  async function readConversation(type, id) {
    await api(`/conversations/${encodeURIComponent(type)}/${encodeURIComponent(id)}/read`, {
      method: "POST", body: JSON.stringify({}),
    });
    await reloadInbox();
  }

  function showConversation(conversation, current) {
    if (activeConversation !== current) return;
    const history = document.querySelector("[data-conversation-history]");
    history.innerHTML = conversationMarkup(conversation);
    history.scrollTop = history.scrollHeight;
    const key = `${current.type}:${current.id}`;
    const thread = conversationThreads.get(key);
    const work = findWork(current.type, current.id);
    const latest = conversation?.messages?.at(-1);
    if (thread || (work && latest)) {
      conversationThreads.set(key, {
        subjectType: current.type, subjectId: current.id, studentName: work?.studentName || thread.studentName,
        title: thread?.title || (work && workTitle(work)), unreadCount: conversation?.unreadCount || 0,
        preview: latest?.text || latest?.attachments?.[0]?.originalFilename || thread?.preview,
        occurredAt: latest?.createdAt || thread?.occurredAt,
      });
      renderThreads();
    }
  }

  async function openAdminConversation(type, id, title = null, inline = false) {
    if (conversationForm.querySelector('button[type="submit"]:disabled')) return;
    const current = { type, id: String(id), inline };
    activeConversation = current;
    const thread = conversationThreads.get(`${type}:${id}`);
    if (inline) {
      conversationHost.append(conversationBody);
      document.querySelector("[data-message-placeholder]").hidden = true;
      conversationHost.closest(".messenger").classList.add("has-dialogue");
      renderThreads();
    } else {
      conversationDialog.append(conversationBody);
      document.querySelector("[data-message-placeholder]").hidden = false;
      conversationHost.closest(".messenger").classList.remove("has-dialogue");
    }
    const name = thread?.studentName || findWork(type, String(id))?.studentName;
    const badge = document.querySelector("[data-conversation-initials]");
    badge.hidden = !name;
    badge.textContent = name ? initials(name) : "";
    document.querySelector("[data-conversation-title]").textContent = title || name || conversationKind(type);
    document.querySelector("[data-conversation-context]").innerHTML = conversationContext(type, id);
    document.querySelector("[data-conversation-history]").innerHTML = '<p class="detail-empty">Загружаем переписку…</p>';
    document.querySelector("[data-conversation-message]").textContent = "";
    conversationForm.reset();
    resetConversationAttachment(conversationForm);
    if (!inline && !conversationDialog.open) conversationDialog.showModal();
    if (inline) conversationBody.querySelector("[data-close-conversation]").focus();
    try {
      const payload = await api(`/conversations/${encodeURIComponent(type)}/${encodeURIComponent(id)}`);
      showConversation(payload.conversation, current);
      if (activeConversation === current && payload.conversation?.unreadCount) await readConversation(type, id);
    } catch (error) {
      if (activeConversation === current) document.querySelector("[data-conversation-history]").innerHTML = `<p class="detail-empty">${escapeHtml(error.message)}</p>`;
    }
  }

  function attemptConversationMarkup(conversation, attemptId) {
    return `<section class="attempt-conversation" data-attempt-conversation="${attemptId}"><h3>Переписка по попытке</h3><div class="conversation-history">${conversationMarkup(conversation)}</div><form class="conversation-reply-form" data-inline-conversation-form="test_attempt:${attemptId}"><label>Ответ ученику<textarea name="body" maxlength="6000" placeholder="Напишите ответ"></textarea></label>${conversationAttachmentPickerMarkup(`attempt-conversation-file-${attemptId}`)}<p class="form-message" data-inline-message role="status" aria-live="polite"></p><button class="primary-button" type="submit">Ответить ученику</button></form></section>`;
  }

  async function openAttempt(attemptId) {
    const pane = studentDetail.querySelector("[data-student-pane]");
    if (!pane || !activeStudentDetails) return;
    const returnTab = ["review", "tests"].includes(activeStudentTab) ? activeStudentTab : "";
    const backLabel = { review: "← К темам на разбор", tests: "← Ко всем попыткам" }[returnTab] || "Закрыть ответы";
    const backButton = `<button class="action-button" type="button" data-back-to-attempts="${returnTab}">${backLabel}</button>`;
    pane.innerHTML = `<div class="table-state">Загружаем ответы…</div>`;
    pane.scrollIntoView({ block: "start" });
    const loading = pane.firstElementChild;
    try {
      const [payload, conversationPayload] = await Promise.all([
        api(`/students/${activeStudentDetails.student.id}/test-attempts/${attemptId}`),
        api(`/conversations/test_attempt/${attemptId}`),
      ]);
      if (!loading.isConnected) return;
      const attempt = payload.attempt;
      pane.innerHTML = `<section class="attempt-detail">${backButton}<div class="attempt-detail-heading"><div><h3>${escapeHtml(attempt.title)}</h3><p>${dateTime(attempt.submittedAt)} · попытка №${attempt.attemptNumber} · версия ${attempt.version || "не сохранена"}</p></div><strong>${attempt.score === null ? "Без автоматического балла" : `${attempt.score} / ${attempt.maxScore} · ${Math.round(attempt.percentage)}%`}</strong></div>${attempt.detailsAvailable ? `<div class="attempt-questions">${attempt.questions.map((question) => `<article class="attempt-question ${question.isCorrect === true ? "is-correct" : question.isCorrect === false ? "is-incorrect" : ""}"><header><strong>Задание ${question.number}</strong><span>${question.isCorrect === true ? "Верно" : question.isCorrect === false ? "Неверно" : "Не проверяется автоматически"}</span></header><p>${escapeHtml(question.prompt)}</p>${question.options.length ? `<ul>${question.options.map((option) => `<li>${escapeHtml(option.text)}</li>`).join("")}</ul>` : ""}<dl><div><dt>Ответ ученика</dt><dd>${question.studentAnswers.length ? question.studentAnswers.map(escapeHtml).join(", ") : "Нет ответа"}</dd></div><div><dt>Верный ответ</dt><dd>${question.correctAnswers.length ? question.correctAnswers.map(escapeHtml).join(", ") : "Не задан для автопроверки"}</dd></div></dl>${question.explanation ? `<p class="attempt-explanation">${escapeHtml(question.explanation)}</p>` : ""}</article>`).join("")}</div>` : `<p class="detail-empty attempt-unavailable">${escapeHtml(payload.message || "Подробные ответы недоступны.")}</p>`}${attemptConversationMarkup(conversationPayload.conversation, attemptId)}</section>`;
      if (conversationPayload.conversation.unreadCount) await readConversation("test_attempt", attemptId);
      try {
        await api(`/inbox/test-attempts/${encodeURIComponent(attemptId)}/seen`, {
          method: "POST", body: JSON.stringify({}),
        });
        await reloadInbox();
      } catch {
        // The detailed attempt is still useful if acknowledging the queue item fails.
      }
    } catch (error) {
      if (loading.isConnected) pane.innerHTML = `${backButton}<div class="table-state">${escapeHtml(error.message)}</div>`;
    }
  }

  async function openStudent(id) {
    const request = ++studentRequest;
    activeStudentDetails = null;
    studentBrowse.hidden = true;
    studentDetail.hidden = false;
    const backButton = studentBackLink();
    studentDetail.innerHTML = `<div class="detail-block">${backButton}<div class="table-state">Загружаем карточку ученика…</div></div>`;
    try {
      const [details, progressHub, conversation] = await Promise.all([
        api(`/students/${id}/details`),
        api(`/students/${id}/progress-hub`),
        api(`/students/${id}/messages`).catch((error) => ({ messages: [], error: error.message })),
      ]);
      if (request !== studentRequest) return false;
      renderStudentDetail({ ...details, progressHub, messages: conversation.messages, messagesError: conversation.error });
      return true;
    }
    catch (error) {
      if (request === studentRequest) studentDetail.innerHTML = `<div class="detail-block">${backButton}<div class="table-state">${escapeHtml(error.message)}</div></div>`;
      return false;
    }
  }

  function eventTitle(event) {
    if (event.eventType === "lesson") return `${event.topic?.title || topicName(event.topicId)} · часть ${event.lessonPart}`;
    if (event.eventType === "test_deadline") return `Тест · ${event.topic?.title || topicName(event.topicId)}`;
    if (event.eventType === "homework_deadline") return `Вторая часть · ${event.topic?.title || topicName(event.topicId)}`;
    return event.mock?.title || "Тематический пробник";
  }

  function scheduleActions(event) {
    const cancelled = event.status === "cancelled";
    if (event.status === "completed") return `<span class="status status-accepted">Выполнено</span>`;
    const action = cancelled && event.eventType === "lesson" ? "replace" : event.eventType === "lesson" ? "move" : "set_deadline";
    const label = cancelled && event.eventType === "lesson" ? "Создать замену" : event.eventType === "lesson" ? "Перенести" : "Изменить дату";
    return `<input type="date" min="${todayMoscow()}" value="${escapeHtml(event.scheduledDate)}" aria-label="Новая дата"><button class="action-button" type="button" data-schedule-action="${action}">${label}</button>${event.eventType === "lesson" ? `<button class="action-button ${cancelled ? "" : "danger"}" type="button" data-schedule-action="${cancelled ? "restore" : "cancel"}">${cancelled ? "Восстановить" : "Отменить"}</button>` : ""}`;
  }

  function renderSchedule() {
    const student = document.querySelector("[data-schedule-filter='student']").value;
    const type = document.querySelector("[data-schedule-filter='type']").value;
    const period = document.querySelector("[data-schedule-filter='period']").value;
    const currentDay = todayMoscow();
    const filtered = scheduleEvents.filter((event) => (!student || event.student.id === student)
      && (!type || event.eventType === type) && (period === "all" || event.scheduledDate >= currentDay));
    scheduleState.hidden = Boolean(filtered.length);
    scheduleState.textContent = scheduleEvents.length ? "По выбранным фильтрам событий нет" : "Расписание пока не настроено";
    scheduleList.innerHTML = filtered.map((event) => `<article class="schedule-row ${event.status === "cancelled" ? "is-cancelled" : ""}" data-schedule-event="${event.id}" data-student-id="${event.student.id}">
      <div class="schedule-date"><strong>${dateOnly(event.scheduledDate)}</strong><span>${eventTypeNames[event.eventType]}</span></div>
      <div class="schedule-copy"><strong>${escapeHtml(event.student.name)}</strong><span>${escapeHtml(event.student.login)}</span><button class="action-button" type="button" data-open-schedule-student="${event.student.id}">Открыть карточку</button></div>
      <div class="schedule-copy"><strong>${escapeHtml(eventTitle(event))}</strong><span>${event.status === "cancelled" ? "Отменено" : event.originalScheduledDate ? `Перенесено с ${dateOnly(event.originalScheduledDate)}` : "Запланировано"}</span>
        ${event.nextLessonNote && event.eventType === "lesson" && event.status === "scheduled" && event.scheduledDate >= currentDay
          ? `<p class="schedule-lesson-note" data-schedule-lesson-note><strong>Заметка</strong> ${escapeHtml(event.nextLessonNote)}</p>` : ""}
      </div>
      <div class="schedule-actions">${scheduleActions(event)}</div>
    </article>`).join("");
  }

  let scheduleRun = 0;
  async function reloadSchedule() {
    const run = scheduleRun += 1;
    const period = document.querySelector("[data-schedule-filter='period']").value;
    const from = todayMoscow();
    const to = new Date(Date.parse(from) + 21 * 86400000).toISOString().slice(0, 10);
    const { events } = await api({ near: `/schedule?from=${from}&to=${to}`, future: `/schedule?from=${from}` }[period] || "/schedule");
    if (run !== scheduleRun) return;
    scheduleEvents = events;
    scheduleLoaded = true;
    renderSchedule();
  }

  async function openSchedule() {
    scheduleMessage.textContent = "";
    if (!scheduleLoaded) scheduleState.hidden = false;
    try {
      await reloadSchedule();
    } catch (error) {
      scheduleMessage.textContent = error.message;
      if (!scheduleLoaded) scheduleState.hidden = true;
    }
  }

  // A plan or a note changed: the day and, if it was opened, the schedule follow.
  function refreshPlanViews() {
    void reloadToday().catch((error) => { todayMessage.textContent = error.message; });
    if (scheduleLoaded) void reloadSchedule().catch((error) => { scheduleMessage.textContent = error.message; });
  }

  async function openLibrary(name) {
    if (loadedPanels.has(name)) return;
    loadedPanels.add(name);
    try {
      if (name === "tests") {
        adminTests = (await api("/tests")).tests || [];
        renderAdminTests();
      } else {
        materials = (await api("/materials")).materials || [];
        renderMaterials();
      }
    } catch (error) {
      loadedPanels.delete(name);
      const state = name === "tests" ? document.querySelector("[data-tests-state]") : materialState;
      state.hidden = false;
      state.textContent = error.message;
    }
  }

  function renderAdminTests() {
    const query = document.querySelector("[data-test-search]").value.trim().toLocaleLowerCase("ru");
    const filtered = adminTests.filter((test) => !query
      || String(test.lesson).includes(query)
      || test.title.toLocaleLowerCase("ru").includes(query));
    const state = document.querySelector("[data-tests-state]");
    state.hidden = Boolean(filtered.length);
    state.textContent = adminTests.length ? "По запросу тестов нет" : "Тесты не найдены";
    testList.innerHTML = filtered.map((test) => `<article class="test-admin-row">
      <span class="test-admin-number">Тема ${String(test.lesson).padStart(2, "0")}</span>
      <div><h2>${escapeHtml(test.title)}</h2><p>${escapeHtml(test.id)} · ${test.questionCount} вопросов · версия ${test.version}</p></div>
      <button class="action-button" type="button" data-edit-test="${escapeHtml(test.id)}">Редактировать</button>
    </article>`).join("");
  }

  function questionEditor(question) {
    const typeNames = { checkbox: "Несколько ответов", radio: "Один ответ", select: "Один ответ", text: "Текстовый ответ" };
    if (!question.editable) {
      return `<article class="test-question-editor is-readonly" data-editor-question="${escapeHtml(question.id)}"><header><strong>Задание ${question.number}</strong><span>${escapeHtml(typeNames[question.type] || question.type)}</span></header><p>${escapeHtml(question.prompt)}</p><p class="test-editor-error">Этот тип пока доступен только для чтения.</p></article>`;
    }
    const answerEditor = question.type === "text"
      ? `<label class="test-answer-key-field">Верные ответы <small>— один вариант на строку</small><textarea data-accepted-answers rows="3">${escapeHtml((question.acceptedAnswers || []).join("\n"))}</textarea></label>`
      : `<fieldset class="test-option-editor"><legend>Варианты и верный ответ</legend>${question.options.map((option) => `<label class="test-option-line"><input type="${question.type === "checkbox" ? "checkbox" : "radio"}" name="correct-${escapeHtml(question.id)}" value="${escapeHtml(option.id)}" ${option.correct ? "checked" : ""} aria-label="Верный ответ"><input type="text" value="${escapeHtml(option.text)}" data-option-id="${escapeHtml(option.id)}" maxlength="2000" required></label>`).join("")}</fieldset>`;
    return `<article class="test-question-editor" data-editor-question="${escapeHtml(question.id)}" data-question-type="${escapeHtml(question.type)}"><header><strong>Задание ${question.number}</strong><span>${escapeHtml(typeNames[question.type] || question.type)} · ${question.points} б.</span></header><label>Текст вопроса<textarea data-question-prompt rows="3" maxlength="10000" required>${escapeHtml(question.prompt)}</textarea></label>${answerEditor}<p class="test-editor-error" data-question-error></p></article>`;
  }

  function renderAdminTestEditor(test) {
    activeAdminTest = test;
    testBrowser.hidden = true;
    testEditor.hidden = false;
    document.querySelector("[data-test-editor-id]").textContent = `${test.id} · версия ${test.version}`;
    document.querySelector("[data-test-editor-title]").textContent = `Тема ${String(test.lesson).padStart(2, "0")} · ${test.title}`;
    document.querySelector("[data-test-editor-meta]").textContent = `${test.questionCount} вопросов. Изменения применяются только к новым попыткам.`;
    document.querySelector("[data-test-editor-message]").textContent = "";
    document.querySelector("[data-test-editor-questions]").innerHTML = test.questions.map(questionEditor).join("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function openAdminTest(testId) {
    document.querySelector("[data-tests-message]").textContent = "Загружаем тест…";
    try {
      const payload = await api(`/tests/${encodeURIComponent(testId)}`);
      document.querySelector("[data-tests-message]").textContent = "";
      renderAdminTestEditor(payload.test);
    } catch (error) {
      document.querySelector("[data-tests-message]").textContent = error.message;
    }
  }

  function editorPayload() {
    let valid = true;
    const questions = [...document.querySelectorAll("[data-editor-question]")].map((card) => {
      const source = activeAdminTest.questions.find((question) => question.id === card.dataset.editorQuestion);
      if (!source?.editable) return { id: source.id, type: source.type, prompt: source.prompt };
      const error = card.querySelector("[data-question-error]");
      const prompt = card.querySelector("[data-question-prompt]").value.trim();
      let message = prompt ? "" : "Введите текст вопроса.";
      const result = { id: source.id, type: source.type, prompt };
      if (source.type === "text") {
        result.acceptedAnswers = card.querySelector("[data-accepted-answers]").value.split("\n").map((value) => value.trim()).filter(Boolean);
        if (!result.acceptedAnswers.length) message ||= "Укажите хотя бы один верный ответ.";
        if (new Set(result.acceptedAnswers.map((value) => value.toLocaleLowerCase("ru"))).size !== result.acceptedAnswers.length) message ||= "Уберите повторяющиеся верные ответы.";
      } else {
        result.options = [...card.querySelectorAll("[data-option-id]")].map((input) => ({
          id: input.dataset.optionId,
          text: input.value.trim(),
          correct: card.querySelector(`[name="correct-${source.id}"][value="${input.dataset.optionId}"]`).checked,
        }));
        const correctCount = result.options.filter((option) => option.correct).length;
        if (result.options.some((option) => !option.text)) message ||= "Заполните все варианты.";
        if (new Set(result.options.map((option) => option.text.toLocaleLowerCase("ru"))).size !== result.options.length) message ||= "Варианты не должны повторяться.";
        if (source.type === "checkbox" && correctCount < 1) message ||= "Отметьте верные ответы.";
        if (["radio", "select"].includes(source.type) && correctCount !== 1) message ||= "Отметьте ровно один верный ответ.";
      }
      error.textContent = message;
      card.classList.toggle("has-error", Boolean(message));
      if (message) valid = false;
      return result;
    });
    return valid ? { questions } : null;
  }

  function showAccessError(error) {
    document.body.classList.add("has-access-error");
    document.querySelectorAll("[data-panel], .admin-sidebar, [data-toggle-menu]").forEach((element) => element.classList.add("is-hidden"));
    document.querySelector("[data-access-state]").classList.remove("is-hidden");
    document.querySelector("[data-access-message]").textContent = error.status === 403
      ? "Эта страница доступна только преподавателю."
      : "Войдите в аккаунт преподавателя и откройте ссылку снова.";
  }

  function fillMaterialOptions() {
    if (courseSections.length) {
      sectionNames = Object.fromEntries(courseSections.map((section) => [section.id, section.label]));
    }
    const sections = Object.entries(sectionNames).map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join("");
    document.querySelector("[data-material-filter='section']").innerHTML = `<option value="">Все разделы</option>${sections}`;
    materialForm.elements.sectionId.innerHTML = `<option value="">Выберите раздел</option>${sections}`;
    const topics = courseTopics.map((topic) => `<option value="${escapeHtml(topic.id)}" data-section="${escapeHtml(topic.sectionId)}">Тема №${String(topic.lesson).padStart(2, "0")} — ${escapeHtml(topic.title)}</option>`).join("");
    document.querySelector("[data-material-filter='topic']").innerHTML = `<option value="">Все темы</option>${topics}`;
    materialForm.elements.topicId.innerHTML = `<option value="">Выберите тему</option>${topics}`;
  }

  function syncMaterialScopeFields(clearHiddenValues = false) {
    const type = materialForm.elements.type.value;
    const fixedTopic = type === "notes" || type === "homework";
    const scopeSelect = materialForm.elements.scope;
    if (fixedTopic) scopeSelect.value = "topic";
    scopeSelect.disabled = fixedTopic;
    document.querySelector("[data-material-scope-field]").hidden = fixedTopic;
    const placement = document.querySelector("[data-material-placement]");
    placement.hidden = !fixedTopic;
    placement.textContent = type === "notes"
      ? "Ученик откроет файл в карточке «Конспект» выбранной темы."
      : "Ученик откроет файл во вкладке «Вторая часть / ДЗ» выбранной темы.";
    const scope = scopeSelect.value;
    const section = materialForm.elements.sectionId.value;
    const sectionField = document.querySelector("[data-material-section-field]");
    const topicField = document.querySelector("[data-material-topic-field]");
    const needsSection = scope === "section" || scope === "topic";
    const needsTopic = scope === "topic";
    sectionField.hidden = !needsSection;
    topicField.hidden = !needsTopic;
    materialForm.elements.sectionId.disabled = !needsSection;
    materialForm.elements.sectionId.required = needsSection;
    materialForm.elements.topicId.disabled = !needsTopic;
    materialForm.elements.topicId.required = needsTopic;
    if (clearHiddenValues && !needsSection) materialForm.elements.sectionId.value = "";
    if (clearHiddenValues && !needsTopic) materialForm.elements.topicId.value = "";
    [...materialForm.elements.topicId.options].forEach((option) => {
      option.hidden = Boolean(option.value && option.dataset.section !== section);
    });
    const selected = materialForm.elements.topicId.selectedOptions[0];
    if (selected?.hidden) materialForm.elements.topicId.value = "";
  }

  function renderMaterials() {
    const filters = Object.fromEntries([...document.querySelectorAll("[data-material-filter]")].map((element) => [element.dataset.materialFilter, element.value.trim()]));
    const query = filters.search.toLocaleLowerCase("ru");
    const filtered = materials.filter((item) => (!filters.scope || item.scope === filters.scope)
      && (!filters.section || item.sectionId === filters.section)
      && (!filters.topic || item.topicId === filters.topic) && (!filters.type || item.type === filters.type)
      && (!filters.status || item.status === filters.status)
      && (!query || item.title.toLocaleLowerCase("ru").includes(query)
        || item.subtitle?.toLocaleLowerCase("ru").includes(query)
        || item.fileName.toLocaleLowerCase("ru").includes(query)));
    materialState.hidden = Boolean(filtered.length);
    materialState.textContent = materials.length ? "По выбранным фильтрам материалов нет" : "Материалы пока не добавлены";
    materialList.hidden = !filtered.length;
    materialList.innerHTML = filtered.length ? `<table class="admin-table material-table"><thead><tr><th scope="col">Название</th><th scope="col">Раздел</th><th scope="col">Тип</th><th scope="col">Статус</th><th scope="col"><span class="sr-only">Действия</span></th></tr></thead><tbody>${filtered.map((item) => {
      const location = item.scope === "course" ? materialScopeNames.course
        : item.sectionLabel || sectionNames[item.sectionId] || materialScopeNames[item.scope];
      return `<tr data-material-id="${item.id}">
        <td data-label="Название"><div class="name-cell"><span class="icon-tile">${icon("file")}</span><div><button class="table-open" type="button" data-edit-material="${item.id}">${escapeHtml(item.title)}</button>${item.subtitle ? `<span class="secondary-copy">${escapeHtml(item.subtitle)}</span>` : ""}</div></div></td>
        <td data-label="Раздел">${escapeHtml(location)}${item.topicId ? `<span class="secondary-copy">${escapeHtml(topicName(item.topicId))}</span>` : ""}</td>
        <td data-label="Тип"><span class="type-tag">${escapeHtml(item.typeLabel)}</span></td>
        <td data-label="Статус"><span class="status status-${item.status}">${materialStatusNames[item.status]}</span></td>
        <td class="table-actions"><details class="row-menu"><summary class="utility-button" aria-label="Действия с материалом">${icon("more")}</summary><div class="action-menu">
          <a href="${escapeHtml(item.downloadUrl)}">Скачать ${escapeHtml(feedbackRenderer.displayFilename(item.fileName))}</a><button type="button" data-edit-material="${item.id}">Редактировать</button>
          ${item.status !== "published" ? '<button type="button" data-material-status="published">Опубликовать</button>' : '<button type="button" data-material-status="hidden">Скрыть</button>'}
          ${item.status !== "archived" ? '<button type="button" data-material-status="archived">В архив</button>' : ""}
        </div></details></td></tr>`;
    }).join("")}</tbody></table>` : "";
  }

  function materialPayload(form = materialForm) {
    return {
      title: form.elements.title.value.trim(),
      type: form.elements.type.value,
      scope: form.elements.scope.value,
      sectionId: form.elements.scope.value === "course" ? null : form.elements.sectionId.value || null,
      topicId: form.elements.scope.value === "topic" ? form.elements.topicId.value || null : null,
      subtitle: form.elements.subtitle.value.trim() || null,
      referenceKey: form.elements.referenceKey.value.trim() || null,
      contentVersion: form.elements.contentVersion.value.trim() || null,
      status: form.elements.status.value,
      sortOrder: Number(form.elements.sortOrder.value || 0),
    };
  }

  async function uploadMaterial(path, file, metadata = null, method = "POST") {
    const extension = file.name.toLocaleLowerCase("en").match(/\.[^.]+$/)?.[0] || "";
    const mimeByExtension = { ".pdf": "application/pdf", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
    const headers = { "content-type": file.type || mimeByExtension[extension] || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) };
    if (metadata) headers["x-material-metadata"] = encodeURIComponent(JSON.stringify(metadata));
    const response = await fetch(`/api/admin${path}`, { method, credentials: "same-origin", headers, body: file });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error?.message || "Не удалось загрузить файл");
    return payload;
  }

  function openMaterialDialog(material = null, type = "notes") {
    materialForm.reset();
    materialForm.elements.materialId.value = material?.id || "";
    materialForm.elements.title.value = material?.title || "";
    materialForm.elements.type.value = material?.type || type;
    materialForm.elements.scope.value = material?.scope || "course";
    const selectedTopic = courseTopics.find((topic) => topic.id === document.querySelector("[data-material-filter='topic']").value);
    materialForm.elements.sectionId.value = material
      ? material.sectionId || ""
      : selectedTopic?.sectionId || document.querySelector("[data-material-filter='section']").value;
    materialForm.elements.topicId.value = material ? material.topicId || "" : selectedTopic?.id || "";
    materialForm.elements.subtitle.value = material?.subtitle || "";
    materialForm.elements.status.value = material?.status || "published";
    materialForm.elements.sortOrder.value = material?.sortOrder || 0;
    materialForm.elements.referenceKey.value = material?.referenceKey || "";
    materialForm.elements.contentVersion.value = material?.contentVersion || "";
    syncMaterialScopeFields();
    materialForm.elements.file.required = !material;
    document.querySelector("[data-material-dialog-title]").textContent = material ? "Изменить материал" : "Новый материал";
    document.querySelector("[data-material-file-help]").textContent = material ? `— оставить пустым или заменить файл «${feedbackRenderer.displayFilename(material.fileName)}»` : "— PDF, DOCX, JPG или PNG; до 25 МБ";
    document.querySelector("[data-material-form-message]").textContent = "";
    materialDialog.showModal();
    materialForm.elements.title.focus();
  }

  async function loadWorkspace() {
    try {
      await api("/access");
    } catch (error) {
      showAccessError(error);
      return;
    }
    window.TelegramConnect?.refresh();
    window.PushConnect?.refresh();
    renderToday();
    const home = refreshHome();
    try {
      const [studentPayload, catalogPayload] = await Promise.all([api("/students"), api("/course-catalog")]);
      students = studentPayload.students;
      courseTopics = catalogPayload.topics || [];
      courseSections = catalogPayload.sections || [];
      document.querySelector("[data-homework-section]").innerHTML += courseSections.map(
        (section) => `<option value="${section.id}">${escapeHtml(section.label || section.name)}</option>`,
      ).join("");
      fillMaterialOptions(); updateFilterOptions(); renderStudents(); renderSettings();
      if (inboxLoaded) renderInbox();
      if (workQueueLoaded) renderHomeworkQueue();
      renderToday();
    } catch (error) {
      await home;
      todayMessage.textContent = `${error.message}. Обновите страницу.`;
    }
  }

  function openStudentDialog(student = null) {
    const legacyName = student && !student.firstName && !student.lastName ? String(student.name || "").trim() : "";
    const note = document.querySelector("[data-legacy-name]");
    studentForm.reset();
    studentForm.elements.studentId.value = student?.id || "";
    studentForm.elements.firstName.value = student?.firstName || "";
    studentForm.elements.lastName.value = student?.lastName || "";
    studentForm.elements.middleName.value = student?.middleName || "";
    studentForm.elements.login.value = student?.login || "";
    note.hidden = !legacyName;
    note.textContent = legacyName ? `Ранее сохранено: ${legacyName}. Укажите имя и фамилию в отдельных полях.` : "";
    document.querySelector("[data-dialog-title]").textContent = student ? "Изменить ученика" : "Новый ученик";
    document.querySelector("[data-dialog-submit]").textContent = student ? "Сохранить" : "Создать";
    document.querySelector("[data-dialog-message]").textContent = "";
    studentDialog.showModal();
    studentForm.elements.firstName.focus();
  }

  function showLink(url, title, expiresAt) {
    generatedLink.value = url;
    document.querySelector("[data-link-title]").textContent = title;
    document.querySelector("[data-link-expiry]").textContent = expiresAt ? `Действует до ${dateTime(expiresAt)}.` : "";
    document.querySelector("[data-copy-message]").textContent = "";
    linkDialog.showModal();
  }

  async function performAccountAction(button) {
    const student = students.find((item) => item.id === button.dataset.id);
    if (!student) return;
    const action = button.dataset.accountAction;
    if (action === "edit") { openStudentDialog(student); return; }
    if (action === "archive" && !window.confirm(`Перенести ${student.name} в архив?`)) return;
    const message = button.closest("[data-student-detail]")?.querySelector("[data-card-message]") || adminMessage;
    button.disabled = true;
    message.textContent = "";
    try {
      const routes = { activation: "activation-link", reset: "password-reset-link", block: "block", unblock: "unblock", archive: "archive" };
      const payload = await api(`/students/${student.id}/${routes[action]}`, { method: "POST" });
      if (payload.student) students = students.map((item) => item.id === student.id ? { ...item, ...payload.student } : item);
      if (payload.url) {
        if (action === "activation") students = students.map((item) => item.id === student.id ? { ...item, activationExpiresAt: payload.expiresAt, activationLinkStatus: "valid" } : item);
        showLink(payload.url, action === "reset" ? "Ссылка для смены пароля" : "Ссылка для активации", payload.expiresAt);
      }
      renderStudents(); renderSettings(); updateFilterOptions();
      if (activeStudentDetails?.student.id === student.id && payload.student) await openStudent(student.id);
    } catch (error) { message.textContent = error.message; button.disabled = false; }
  }

  function planFormValue() {
    const topicLessonCounts = Object.fromEntries(
      [...planTopicCounts.querySelectorAll("[data-topic-lesson-count]")].filter((select) => select.value)
        .map((select) => [select.dataset.topicLessonCount, Number(select.value)]),
    );
    return {
      startTopicId: studyPlanForm.elements.startTopicId.value,
      lessonWeekdays: [...studyPlanForm.querySelectorAll("input[name='lessonWeekday']:checked")].map((input) => Number(input.value)),
      effectiveFrom: studyPlanForm.elements.effectiveFrom.value || null,
      targetEndDate: studyPlanForm.elements.targetEndDate.value || null,
      topicLessonCounts,
    };
  }

  function planDateChangesMarkup(changes) {
    if (!changes) return "";
    if (!changes.length) return '<p class="secondary-copy plan-date-changes">Переносов нет.</p>';
    const rows = (entries) => `<ul class="plan-date-change-list">${entries.map((change) => {
      const deadlineLabel = { test_deadline: "Срок теста", homework_deadline: "Срок ДЗ" }[change.eventType];
      const title = deadlineLabel ? `${deadlineLabel} · ${topicName(change.topicId)}` : eventTitle(change);
      const dates = change.before && change.after
        ? `<time datetime="${change.before}">${dateOnly(change.before)}</time><span aria-label="перенос на"> → </span><time datetime="${change.after}">${dateOnly(change.after)}</time>`
        : change.after ? `Добавлено · ${dateOnly(change.after)}` : `Убрано · ${dateOnly(change.before)}`;
      return `<li><span>${escapeHtml(title)}</span><span class="plan-date-change-dates">${dates}</span></li>`;
    }).join("")}</ul>`;
    const remaining = changes.slice(4);
    return `<div class="plan-date-changes">
      <h4>Что изменится в расписании</h4>
      ${rows(changes.slice(0, 4))}
      ${remaining.length ? `<details><summary>Остальные изменения (${remaining.length})</summary>${rows(remaining)}</details>` : ""}
    </div>`;
  }

  function renderPlanPreview(preview) {
    const panel = document.querySelector("[data-study-plan-preview-panel]");
    const summary = preview.summary;
    const weekdays = (preview.settings.lessonWeekdays || []).map((weekday) => ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"][weekday]).join(" / ");
    panel.hidden = false;
    panel.innerHTML = `<h3>Предварительный расчёт</h3><dl><div><dt>Учебные дни</dt><dd>${escapeHtml(weekdays)}</dd></div><div><dt>Первое занятие</dt><dd>${dateOnly(summary.firstLessonDate)}</dd></div><div><dt>Ожидаемое завершение</dt><dd>${dateOnly(summary.expectedEndDate)}</dd></div><div><dt>Тем в программе</dt><dd>${summary.topicCount}</dd></div><div><dt>Занятий</dt><dd>${summary.lessonCount}</dd></div><div><dt>Обязательных пробников</dt><dd>${summary.thematicMockCount}</dd></div></dl>${(summary.warnings || []).map((warning) => `<p class="study-plan-warning">${escapeHtml(warning.message)} Не хватает учебных слотов: ${warning.missingLessonSlots}.</p>`).join("")}`;
    panel.insertAdjacentHTML("beforeend", planDateChangesMarkup(preview.dateChanges));
  }

  function renderStudyPlanEvents(payload) {
    activeStudyPlan = payload;
    if (activePlanStudent.id === activeStudentDetails?.student.id) {
      activeStudentDetails.studyPlan = payload;
      renderCardPlan();
      renderChecklist();
    }
    const section = document.querySelector("[data-study-plan-current]");
    const container = document.querySelector("[data-study-plan-events]");
    section.hidden = !payload.plan;
    if (!payload.plan) { container.innerHTML = ""; return; }
    const today = todayMoscow();
    document.getElementById("study-plan-recalculate-date").min = today;
    const events = (payload.events || []).filter((event) => event.scheduledDate >= today || event.status === "cancelled");
    container.innerHTML = events.length ? events.map((event) => {
      const isLesson = event.eventType === "lesson";
      const cancelled = event.status === "cancelled";
      const action = cancelled && isLesson ? "replace" : isLesson ? "move" : "set_deadline";
      return `<article class="study-plan-event ${cancelled ? "is-cancelled" : ""}" data-plan-event="${event.id}"><div class="study-plan-event-date"><strong>${escapeHtml(event.scheduledDate)}</strong><span>${cancelled ? "Отменено" : event.originalScheduledDate ? "Перенесено" : "Запланировано"}</span></div><div class="study-plan-event-copy"><strong>${escapeHtml(eventTitle(event))}</strong><span>${escapeHtml(event.topic?.sectionLabel || event.mock?.sectionLabel || "")}</span></div><div class="study-plan-event-actions"><input type="date" min="${today}" value="${escapeHtml(event.scheduledDate)}" aria-label="Новая дата события"><button class="action-button" type="button" data-event-action="${action}">${cancelled && isLesson ? "Создать замену" : isLesson ? "Перенести" : "Изменить дату"}</button>${isLesson ? `<button class="action-button ${cancelled ? "" : "danger"}" type="button" data-event-action="${cancelled ? "restore" : "cancel"}">${cancelled ? "Восстановить" : "Отменить"}</button>` : ""}</div></article>`;
    }).join("") : `<div class="table-state">Будущих событий пока нет</div>`;
    document.getElementById("study-plan-recalculate-date").value ||= today;
  }

  function applyStudyPlanForm(plan) {
    studyPlanForm.elements.startTopicId.value = plan?.startTopicId || courseTopics[0]?.id || "";
    studyPlanForm.elements.effectiveFrom.value = plan?.effectiveFrom || "";
    studyPlanForm.elements.targetEndDate.value = plan?.targetEndDate || "";
    const selectedDays = new Set(plan?.lessonWeekdays || [2, 4]);
    studyPlanForm.querySelectorAll("input[name='lessonWeekday']").forEach((input) => {
      input.checked = selectedDays.has(Number(input.value));
    });
    const defaultCount = plan?.lessonsPerTopic || 2;
    const expanded = new Set([...planTopicCounts.querySelectorAll("details[open]")].map((section) => section.dataset.planSection));
    const label = (count) => count === 1 ? "1 занятие" : `${count} занятия`;
    planTopicCounts.innerHTML = courseSections.map((section) => `<details data-plan-section="${section.id}"${expanded.has(section.id) ? " open" : ""}>
      <summary>${escapeHtml(section.label)}</summary>
      ${courseTopics.filter((topic) => topic.sectionId === section.id).map((topic) => {
        const count = plan?.topicLessonCounts?.[topic.id];
        const options = [1, 2].filter((value) => value !== defaultCount);
        return `<label class="plan-topic-count">
          <span>${escapeHtml(topicName(topic.id))}</span>
          <select data-topic-lesson-count="${topic.id}">
            <option value="">${label(defaultCount)}</option>
            ${options.map((value) => `<option value="${value}"${value === count ? " selected" : ""}>${label(value)}</option>`).join("")}
          </select>
        </label>`;
      }).join("")}
    </details>`).join("");
  }

  function isCurrentStudyPlan(request) {
    return request === studyPlanRequest && studyPlanDialog.open;
  }

  async function openStudyPlan(student) {
    const request = ++studyPlanRequest;
    activePlanStudent = student;
    activeStudyPlan = null;
    previewSignature = null;
    document.querySelector("[data-study-plan-title]").textContent = student.name;
    document.querySelector("[data-study-plan-message]").textContent = "Загружаем расписание…";
    document.querySelector("[data-study-plan-preview-panel]").hidden = true;
    document.querySelector("[data-study-plan-current]").hidden = true;
    planTopicCounts.replaceChildren();
    const actions = studyPlanForm.querySelectorAll("button");
    actions.forEach((button) => { button.disabled = true; });
    studyPlanForm.elements.startTopicId.innerHTML = courseTopics.map((topic) => `<option value="${escapeHtml(topic.id)}">Тема №${String(topic.lesson).padStart(2, "0")} — ${escapeHtml(topic.title)}</option>`).join("");
    studyPlanDialog.showModal();
    try {
      const payload = await api(`/students/${student.id}/study-plan`);
      if (!isCurrentStudyPlan(request)) return;
      const plan = payload.plan;
      applyStudyPlanForm(plan);
      document.querySelector("[data-study-plan-message]").textContent = plan ? "Настройки загружены. Изменения пересчитывают только будущее." : "Расписание пока не настроено.";
      renderStudyPlanEvents(payload);
      actions.forEach((button) => { button.disabled = false; });
    } catch (error) {
      if (isCurrentStudyPlan(request)) document.querySelector("[data-study-plan-message]").textContent = error.message;
    }
  }

  function activatePanel(name) {
    if (activePanel === "review" && name !== "review") {
      if (workReviewBody.querySelector("[data-save-review]:disabled")) return false;
      if (reviewFiles.length && !window.confirm("Документ с разбором ещё не отправлен. Уйти без отправки?")) return false;
      reviewFiles = [];
      openedWork?.destroy();
      openedWork = null;
    }
    if (activePanel === "exam-review" && name !== "exam-review" && !adminExams.leaveReview()) return false;
    const previous = activePanel;
    if (name === "exam-review") examReturn = previous;
    activePanel = name;
    const selectedTab = { review: reviewReturn, "exam-review": examReturn, tests: "materials", exams: "materials", "exam-keys": "materials" }[name] || name;
    document.querySelectorAll("[data-tab]").forEach((item) => {
      const active = item.matches(".admin-tab, .utility-button") && item.dataset.tab === selectedTab;
      item.classList.toggle("is-active", active);
      if (active) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-panel]").forEach((panel) => panel.classList.toggle("is-hidden", panel.dataset.panel !== name));
    setNavigation(false);
    window.scrollTo(0, 0);
    if (["homework", "messages", "inbox"].includes(selectedTab)) document.querySelector("[data-former-sections]").open = true;
    if (name === "students" && !studentBrowse.hidden) void loadStudentProgress();
    if (name === "schedule") void openSchedule();
    if (name === "tests" || name === "materials") void openLibrary(name);
    if (name === "exams") void adminExams.openList();
    if (name === "home" && previous !== "home" && Date.now() - todayLoadedAt > 60000) void refreshHome();
    return true;
  }
  const themeToggle = document.querySelector("[data-toggle-theme]");
  const showTheme = () => {
    themeToggle.querySelector("[data-theme-label]").textContent = document.documentElement.dataset.theme === "dark" ? "Светлая тема" : "Тёмная тема";
  };
  themeToggle.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("daria-ege-color-theme", theme); } catch { /* The choice lasts until the page is closed. */ }
    showTheme();
  });
  showTheme();
  const navigationToggle = document.querySelector("[data-toggle-menu]");
  function setNavigation(open) {
    document.body.classList.toggle("has-open-menu", open);
    navigationToggle.setAttribute("aria-expanded", String(open));
    navigationToggle.setAttribute("aria-label", open ? "Закрыть меню" : "Открыть меню");
  }
  navigationToggle.addEventListener("click", () => {
    const open = navigationToggle.getAttribute("aria-expanded") === "false";
    setNavigation(open);
    if (open) document.querySelector(".admin-tab.is-active, .admin-tab")?.focus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.body.classList.contains("has-open-menu")) {
      setNavigation(false);
      navigationToggle.focus();
    }
  });
  document.addEventListener("click", (event) => {
    document.querySelectorAll(".row-menu[open], .account-menu[open]").forEach((menu) => {
      if (!menu.contains(event.target) || event.target.closest(".action-menu :is(button, a)")) menu.open = false;
    });
  });
  function showWorkFilter(filter) {
    if (!activatePanel("homework")) return;
    document.querySelector("[data-homework-filter]").value = filter;
    document.querySelector("[data-homework-section]").value = "";
    document.querySelector("[data-homework-search]").value = "";
    renderHomeworkQueue();
    focusPanelHeading(activePanel);
  }
  function focusPanelHeading(name) {
    const heading = document.querySelector(`[data-panel="${name}"] h1`);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
  document.querySelectorAll("[data-go-works]").forEach((button) => button.addEventListener("click", () => showWorkFilter(button.dataset.goWorks)));
  document.querySelectorAll("[data-tab]").forEach((tab) => tab.addEventListener("click", () => {
    if (!activatePanel(tab.dataset.tab)) return;
    if (tab.dataset.tab === "students") {
      studentReturn = "students";
      studentBrowse.hidden = false;
      studentDetail.hidden = true;
      activeStudentDetails = null;
      studentRequest += 1;
      document.querySelector("[data-student-status]").value = tab.dataset.studentScope || "";
      renderStudents();
      void loadStudentProgress();
    }
    focusPanelHeading(activePanel);
  }));
  threadList.addEventListener("click", (event) => {
    const thread = event.target.closest("[data-open-thread]");
    if (!thread || conversationForm.querySelector('button[type="submit"]:disabled')) return;
    const [type, id] = thread.dataset.openThread.split(":");
    void openAdminConversation(type, id, null, true);
  });
  document.querySelector("[data-inbox-filters]").addEventListener("click", (event) => {
    const button = event.target.closest("[data-inbox-kind]");
    if (!button) return;
    activeInboxKind = button.dataset.inboxKind;
    renderInbox();
  });
  document.querySelectorAll("[data-schedule-filter]").forEach((filter) => filter.addEventListener("change", () => {
    if (filter.dataset.scheduleFilter === "period") void openSchedule();
    else renderSchedule();
  }));
  document.querySelectorAll("[data-material-filter]").forEach((filter) => filter.addEventListener(filter.type === "search" ? "input" : "change", renderMaterials));
  materialForm.elements.type.addEventListener("change", () => syncMaterialScopeFields());
  materialForm.elements.scope.addEventListener("change", () => syncMaterialScopeFields(true));
  materialForm.elements.sectionId.addEventListener("change", () => syncMaterialScopeFields(false));
  document.querySelector("[data-test-search]").addEventListener("input", renderAdminTests);
  testList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-edit-test]");
    if (button) openAdminTest(button.dataset.editTest);
  });
  document.querySelector("[data-close-test-editor]").addEventListener("click", () => {
    activeAdminTest = null;
    testEditor.hidden = true;
    testBrowser.hidden = false;
  });
  testEditorForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = editorPayload();
    const status = document.querySelector("[data-test-editor-message]");
    if (!payload) {
      status.textContent = "Исправьте отмеченные вопросы.";
      document.querySelector(".test-question-editor.has-error")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const button = document.querySelector("[data-save-test]");
    button.disabled = true;
    button.textContent = "Сохраняем…";
    status.textContent = "";
    try {
      await api(`/tests/${encodeURIComponent(activeAdminTest.id)}`, { method: "PUT", body: JSON.stringify(payload) });
      const refreshed = await api(`/tests/${encodeURIComponent(activeAdminTest.id)}`);
      adminTests = (await api("/tests")).tests || [];
      renderAdminTests();
      renderAdminTestEditor(refreshed.test);
      document.querySelector("[data-test-editor-message]").textContent = "Тест сохранён. Новая версия загружена с сервера.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Сохранить тест";
    }
  });
  workReviewPanel.addEventListener("change", (event) => {
    if (!event.target.matches("[data-review-file-input]")) return;
    addReviewFiles(event.target.files);
    event.target.value = "";
  });
  // The whole page accepts the document, so a near miss does not open the file instead of the site.
  for (const type of ["dragover", "dragleave", "drop"]) {
    workReviewPanel.addEventListener(type, (event) => {
      if (![...(event.dataTransfer?.types || [])].includes("Files")) return;
      event.preventDefault();
      workReviewPanel.classList.toggle("is-dropping", type === "dragover");
      if (type === "drop" && !workReviewBody.querySelector("[data-save-review]:disabled")) addReviewFiles(event.dataTransfer.files);
    });
  }
  workReviewPanel.addEventListener("click", (event) => {
    const removeFile = event.target.closest("[data-remove-review-file]");
    if (removeFile && !workReviewBody.querySelector("[data-save-review]:disabled")) {
      reviewFiles.splice(Number(removeFile.dataset.removeReviewFile), 1);
      renderReviewFiles();
      workReviewBody.querySelector("[data-review-file-input]").focus();
      return;
    }
    const add = event.target.closest("[data-add-review-error]");
    if (add) {
      const list = add.closest(".review-errors").querySelector("[data-review-error-list]");
      list.insertAdjacentHTML("beforeend", reviewErrorRowMarkup());
      list.lastElementChild.querySelector("[data-review-error-title]").focus();
      return;
    }
    const remove = event.target.closest("[data-remove-review-error]");
    if (remove) {
      const headingButton = remove.closest(".review-errors").querySelector("[data-add-review-error]");
      remove.closest("[data-review-error-row]").remove();
      headingButton.focus();
    }
    if (event.target.closest("[data-close-work-review]")) {
      if (!activatePanel(reviewReturn)) return;
      activeWorkReview = null;
      if (reviewTrigger?.isConnected) reviewTrigger.focus();
      else focusPanelHeading(reviewReturn);
    }
  });
  workReviewBody.addEventListener("invalid", (event) => {
    const options = event.target.closest(".review-options");
    if (options) options.open = true;
  }, true);
  workReviewBody.addEventListener("submit", async (event) => {
    event.preventDefault();
    const work = activeWorkReview;
    if (!work) return;
    const form = event.target;
    const button = form.querySelector("[data-save-review]");
    const nextButton = form.querySelector("[data-save-review-next]");
    const openNext = event.submitter === nextButton && Boolean(nextButton);
    if (button.disabled) return;
    button.disabled = true;
    if (nextButton) nextButton.disabled = true;
    workReviewMessage.textContent = "Отправляем…";
    workReviewMessage.classList.remove("is-saved");
    try {
      const scoreInput = form.querySelector("[data-review-score]");
      const errors = [...form.querySelectorAll("[data-review-error-row]")].map((errorRow) => {
        const title = errorRow.querySelector("[data-review-error-title]").value.trim();
        const task = errorRow.querySelector("[data-review-error-task]").value;
        return title ? {
          egeTaskNumber: task ? Number(task) : null,
          title,
          comment: errorRow.querySelector("[data-review-error-comment]").value.trim(),
        } : null;
      }).filter(Boolean);
      const { submission } = await api(`/submissions/${work.type}/${work.id}/review`, { method: "PATCH", body: JSON.stringify({
        status: form.elements["review-status"].value,
        teacherComment: form.querySelector("[data-review-comment]").value,
        fileRevision: work.fileRevision,
        ...(scoreInput ? { ...(scoreInput.value === "" ? {} : { scorePercent: scoreInput.valueAsNumber }), errors } : {}),
      }) });
      if (scoreInput) {
        scoreInput.value = submission.reviewScorePercent ?? "";
        workReviewBody.querySelector("[data-review-history]").innerHTML = reviewHistoryMarkup(submission);
      }
      const errorList = form.querySelector("[data-review-error-list]");
      if (errorList) errorList.innerHTML = reviewErrorRowMarkup();
      form.closest(".review-area").querySelector(".review-options")?.removeAttribute("open");
      activeWorkReview = submission;
      homeworkSubmissions = homeworkSubmissions.map((item) =>
        item.type === submission.type && item.id === submission.id ? submission : item);
      mockSubmissions = mockSubmissions.map((item) =>
        item.type === submission.type && item.id === submission.id ? submission : item);
      progressByStudent.delete(submission.studentId);
      workReviewBody.querySelector("[data-current-work-status]").innerHTML = workStatus(submission);
      renderHomeworkQueue();
      // The grade is stored first: if a document fails, only the document is sent again.
      let documentError = "";
      const documentCount = reviewFiles.length;
      while (reviewFiles.length && !documentError) {
        const [file] = reviewFiles;
        workReviewMessage.textContent = `Отправляем документ «${file.name}»…`;
        try {
          await sendConversationMessage(work.type, work.id, "", file);
          reviewFiles.shift();
          renderReviewFiles();
        } catch (error) {
          documentError = `Оценка отправлена, а документ «${file.name}» нет: ${error.message}. Нажмите «Отправить» ещё раз.`;
        }
      }
      if (documentCount) void loadSentDocuments(submission);
      const result = submission.reviewScorePercent == null ? "" : `: ${submission.reviewScorePercent}%`;
      workReviewMessage.textContent = documentError || `Отправлено ученику${result}${documentCount ? `, документов: ${documentCount}` : ""}.`;
      workReviewMessage.classList.toggle("is-saved", !documentError);
      const queueRefresh = reloadHomeworkQueue();
      void Promise.allSettled([
        refreshWorkLists(),
        activeStudentDetails?.student.id === submission.studentId ? openStudent(submission.studentId) : null,
      ]);
      if (openNext && !documentError) {
        if (!await queueRefresh) {
          workReviewMessage.textContent = "Проверка отправлена, но список работ не обновился. Вернитесь назад и откройте следующую работу.";
          return;
        }
        // The saved work may no longer match the filter. Continue from its position in the original queue.
        const visible = new Set(reviewQueueKeys());
        remainingReviewKeys = remainingReviewKeys.filter((key) => visible.has(key));
        const next = remainingReviewKeys.shift();
        if (next) {
          openWorkReview(...next.split(":"));
          workReviewMessage.textContent = "Предыдущая проверка отправлена.";
          workReviewMessage.classList.add("is-saved");
        } else {
          nextButton.hidden = true;
          workReviewMessage.textContent = "Отправлено. Больше работ в этом списке нет.";
        }
      }
    } catch (error) {
      workReviewMessage.textContent = error.message;
      if (error.status === 409) {
        void Promise.allSettled([reloadHomeworkQueue(), reloadInbox()]);
      }
    } finally {
      button.disabled = false;
      if (nextButton) nextButton.disabled = false;
    }
  });
  document.querySelector(".admin-main").addEventListener("click", (event) => {
    const conversation = event.target.closest("[data-open-work-conversation]");
    if (conversation && (workReviewPanel.contains(conversation) || homeworkList.contains(conversation))) {
      const [type, id] = conversation.dataset.openWorkConversation.split(":");
      void openAdminConversation(type, id);
      return;
    }
    const button = event.target.closest("[data-open-work-review]");
    if (!button) return;
    const [type, id] = button.dataset.openWorkReview.split(":");
    openWorkReview(type, id);
  });
  document.querySelector("[data-panel='home']").addEventListener("click", (event) => {
    const card = event.target.closest("[data-open-card]");
    if (card) { void openCard(card.dataset.openCard, "home"); return; }
    const answer = event.target.closest("[data-answer-message]");
    if (answer) {
      const [studentId, type, id] = answer.dataset.answerMessage.split(":");
      void openCard(studentId, "home", { subject: `${type}:${id}` });
      return;
    }
    const overdue = event.target.closest("[data-write-overdue]");
    if (overdue) {
      const item = today.overdue[Number(overdue.dataset.writeOverdue)];
      const what = item.eventType === "test_deadline" ? "тест" : "вторую часть";
      void openCard(item.studentId, "home", {
        topicId: item.topicId,
        text: `Напоминаю про ${what}. ${topicLine(item.topicId)}. Срок был ${dayMonth(item.date)}.`,
      });
      return;
    }
    const exam = event.target.closest("[data-open-exam-review]");
    if (exam) { void adminExams.openReview(exam.dataset.openExamReview, "home"); return; }
    if (event.target.closest("[data-show-overdue]")) { showAllOverdue = true; renderTodayPlan(); return; }
    if (event.target.closest("[data-show-new-tests]")) {
      activeInboxKind = "test";
      renderInbox();
      activatePanel("inbox");
      focusPanelHeading("inbox");
    }
  });
  document.querySelector("[data-homework-filter]").addEventListener("change", renderHomeworkQueue);
  document.querySelector("[data-homework-section]").addEventListener("change", renderHomeworkQueue);
  document.querySelector("[data-homework-search]").addEventListener("input", renderHomeworkQueue);
  document.querySelector("[data-reload-homework]").addEventListener("click", reloadHomeworkQueue);
  async function refreshWorkLists() {
    students = (await api("/students")).students;
    await reloadInbox();
    renderStudents();
    renderSettings();
    updateFilterOptions();
  }

  inboxList.addEventListener("click", async (event) => {
    const attemptButton = event.target.closest("[data-open-inbox-attempt]");
    if (attemptButton) {
      const [studentId, attemptId] = attemptButton.dataset.openInboxAttempt.split(":");
      studentReturn = "inbox";
      activatePanel("students");
      activeStudentTab = "tests";
      if (!await openStudent(studentId)) return;
      await openAttempt(attemptId);
      return;
    }
    const messageButton = event.target.closest("[data-open-inbox-conversation]");
    if (messageButton) {
      const [type, id] = messageButton.dataset.openInboxConversation.split(":");
      activatePanel("messages");
      await openAdminConversation(type, id, null, true);
      return;
    }
    const conversationButton = event.target.closest("[data-open-work-conversation]");
    if (conversationButton) {
      const [type, id] = conversationButton.dataset.openWorkConversation.split(":");
      await openAdminConversation(type, id);
      return;
    }
  });
  studentSearch.addEventListener("input", renderStudents);
  document.querySelector("[data-student-status]").addEventListener("change", renderStudents);
  studentList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-student]");
    if (!button) return;
    void openCard(button.dataset.openStudent, "students");
  });
  studentDetail.addEventListener("click", async (event) => {
    const removeAttachment = event.target.closest("[data-remove-conversation-file]");
    if (removeAttachment) {
      resetConversationAttachment(removeAttachment.closest("form"));
      return;
    }
    if (event.target.closest("[data-close-student]")) {
      studentRequest += 1;
      studentDetail.hidden = true;
      studentBrowse.hidden = false;
      activeStudentDetails = null;
      if (studentReturn === "students") { window.scrollTo(0, 0); studentSearch.focus({ preventScroll: true }); void loadStudentProgress(); }
      else { activatePanel(studentReturn); focusPanelHeading(studentReturn); }
      studentReturn = "students";
      return;
    }
    const tab = event.target.closest("[data-student-tab]"); if (tab) { renderStudentPane(tab.classList.contains("is-active") ? null : tab.dataset.studentTab); return; }
    const read = event.target.closest("[data-mark-read]");
    if (read) {
      const [type, id] = read.dataset.markRead.split(":");
      read.disabled = true;
      try {
        await readConversation(type, id);
        await reloadStudentMessages();
      } catch (error) {
        studentDetail.querySelector("[data-inline-message]").textContent = error.message;
        read.disabled = false;
      }
      return;
    }
    const attempt = event.target.closest("[data-open-attempt]"); if (attempt) { await openAttempt(attempt.dataset.openAttempt); return; }
    const workConversation = event.target.closest("[data-open-work-conversation]");
    if (workConversation) {
      const [type, id] = workConversation.dataset.openWorkConversation.split(":");
      await openAdminConversation(type, id);
      return;
    }
    const back = event.target.closest("[data-back-to-attempts]");
    if (back) {
      renderStudentPane(back.dataset.backToAttempts);
      if (!back.dataset.backToAttempts) studentDetail.querySelector(".card-checklist").scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.target.closest("[data-review-show-all]")) {
      const filters = studentReviewFilters.get(activeStudentDetails.student.id);
      filters.showAll = !filters.showAll;
      renderStudentReviewTopics();
      return;
    }
    const prepare = event.target.closest("[data-prepare-topic-review]");
    if (prepare) {
      const topicId = prepare.dataset.prepareTopicReview;
      const topic = courseTopics.find((item) => item.id === topicId);
      const input = studentDetail.querySelector("[data-new-recommendation]");
      studentDetail.querySelector("[data-recommendation-topic]").value = topicId;
      if (topic && (!input.value.trim() || input.value === input.dataset.suggested)) {
        input.value = `На следующем занятии разберём ошибки по теме «${topic.title}».`;
        input.dataset.suggested = input.value;
      }
      input.focus();
      return;
    }
    const planButton = event.target.closest("[data-open-study-plan]"); if (planButton) { const student = students.find((item) => item.id === planButton.dataset.openStudyPlan); if (student) openStudyPlan(student); return; }
    const recommendationButton = event.target.closest("[data-save-recommendation]");
    if (recommendationButton) {
      const details = activeStudentDetails;
      const input = studentDetail.querySelector("[data-new-recommendation]");
      const select = studentDetail.querySelector("[data-recommendation-topic]");
      const text = input.value.trim();
      const topicId = select.value;
      const status = studentDetail.querySelector("[data-recommendation-message]");
      if (!text) { status.classList.remove("is-saved"); status.textContent = "Введите текст рекомендации."; input.focus(); return; }
      recommendationButton.disabled = true;
      status.classList.remove("is-saved");
      status.textContent = "Отправляем…";
      try {
        const { recommendation } = await api(`/students/${recommendationButton.dataset.saveRecommendation}/recommendations`, { method: "POST", body: JSON.stringify({ body: text, ...(topicId ? { entityType: "topic", entityKey: topicId } : {}) }) });
        details.progressHub.recommendations = [recommendation, ...(details.progressHub.recommendations || [])];
        if (details === activeStudentDetails && activeStudentTab === "review") {
          renderStudentReviewTopics();
          renderReviewRecommendations();
        }
        if (input.value.trim() === text && select.value === topicId) {
          input.value = "";
          select.value = "";
        }
        status.classList.add("is-saved");
        status.textContent = "Рекомендация отправлена.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        recommendationButton.disabled = false;
      }
      return;
    }
    const accountButton = event.target.closest("[data-account-action]"); if (accountButton) performAccountAction(accountButton);
  });
  studentDetail.addEventListener("submit", async (event) => {
    const note = event.target.closest("[data-next-lesson-note-form]");
    if (note) {
      event.preventDefault();
      await saveStudentLessonNote(note);
      return;
    }
    const message = event.target.closest("[data-student-message-form]");
    if (message) {
      event.preventDefault();
      await sendStudentMessage(message);
      return;
    }
    const form = event.target.closest("[data-inline-conversation-form]");
    if (!form) return;
    event.preventDefault();
    const [type, id] = form.dataset.inlineConversationForm.split(":");
    const status = form.querySelector("[data-inline-message]");
    const button = form.querySelector('button[type="submit"]');
    const body = form.elements.body.value.trim();
    const file = form.elements.attachment?.files[0] || null;
    if (!body && !file) { status.textContent = "Добавьте текст или файл."; return; }
    button.disabled = true; status.textContent = "Отправляем…";
    try {
      await sendConversationMessage(type, id, body, file);
      status.textContent = "Ответ отправлен.";
      await openAttempt(id);
      await reloadInbox();
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  });
  studentDetail.addEventListener("input", (event) => {
    const form = event.target.closest("[data-next-lesson-note-form]");
    if (!form) return;
    const field = form.elements.body;
    form.querySelector("button[type='submit']").disabled = field.readOnly || field.value.trim() === field.defaultValue;
    form.querySelector("[data-next-lesson-note-message]").textContent = "";
  });
  studentDetail.addEventListener("change", (event) => {
    if (event.target.matches("[data-lesson-checkmark]")) {
      void saveLessonCheckmark(event.target);
      return;
    }
    if (event.target.matches("[data-checklist-section]")) {
      checklistSections.set(activeStudentDetails.student.id, event.target.value);
      studentDetail.querySelector("[data-checklist-message]").textContent = "";
      renderChecklist();
      return;
    }
    if (event.target.matches('[name="subject"]')) { messageSubject = event.target.value; return; }
    if (event.target.matches("[data-topic-review-part], [data-topic-review-threshold]")) {
      const filters = studentReviewFilters.get(activeStudentDetails.student.id);
      filters.part = studentDetail.querySelector("[data-topic-review-part]").value;
      filters.threshold = Number(studentDetail.querySelector("[data-topic-review-threshold]").value);
      filters.showAll = false;
      renderStudentReviewTopics();
    }
    if (event.target.matches("[data-attempt-filter]")) renderAttemptList();
    if (event.target.matches('input[name="attachment"]')) {
      const form = event.target.closest("form");
      showConversationAttachment(form, form.querySelector("[data-inline-message]"));
    }
  });
  settingsList.addEventListener("click", (event) => { const button = event.target.closest("[data-account-action]"); if (button) performAccountAction(button); });
  scheduleList.addEventListener("click", async (event) => {
    const studentButton = event.target.closest("[data-open-schedule-student]");
    if (studentButton) { await openCard(studentButton.dataset.openScheduleStudent, "schedule"); return; }
    const button = event.target.closest("[data-schedule-action]"); if (!button) return;
    const row = button.closest("[data-schedule-event]");
    const body = { action: button.dataset.scheduleAction };
    if (["move", "set_deadline", "replace"].includes(body.action)) body.date = row.querySelector("input[type='date']").value;
    if (body.action === "cancel" && !window.confirm("Отменить это занятие? Оно останется в истории.")) return;
    button.disabled = true; scheduleMessage.textContent = "";
    try {
      await api(`/students/${row.dataset.studentId}/study-plan/events/${row.dataset.scheduleEvent}`, { method: "PATCH", body: JSON.stringify(body) });
      await reloadSchedule();
      void reloadToday().catch(() => {});
      scheduleMessage.textContent = "Расписание обновлено.";
    } catch (error) { scheduleMessage.textContent = error.message; button.disabled = false; }
  });

  document.querySelector("[data-create-student]").addEventListener("click", () => openStudentDialog());
  document.querySelectorAll("[data-create-material]").forEach((button) => {
    button.addEventListener("click", () => openMaterialDialog(null, button.dataset.createMaterial));
  });
  document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => studentDialog.close()));
  document.querySelectorAll("[data-close-material]").forEach((button) => button.addEventListener("click", () => materialDialog.close()));
  document.querySelectorAll("[data-close-link]").forEach((button) => button.addEventListener("click", () => linkDialog.close()));
  document.querySelector("[data-close-study-plan]").addEventListener("click", () => studyPlanDialog.close());
  document.querySelector("[data-close-conversation]").addEventListener("click", () => {
    if (!activeConversation?.inline) { conversationDialog.close(); return; }
    const key = `${activeConversation.type}:${activeConversation.id}`;
    activeConversation = null;
    conversationDialog.append(conversationBody);
    document.querySelector("[data-message-placeholder]").hidden = false;
    conversationHost.closest(".messenger").classList.remove("has-dialogue");
    renderThreads();
    threadList.querySelector(`[data-open-thread="${key}"]`)?.focus();
  });
  conversationDialog.addEventListener("close", () => { activeConversation = null; resetConversationAttachment(conversationForm); });
  conversationForm.elements.attachment.addEventListener("change", () => {
    showConversationAttachment(conversationForm, document.querySelector("[data-conversation-message]"));
  });
  conversationForm.querySelector("[data-remove-conversation-file]").addEventListener("click", () => resetConversationAttachment(conversationForm));
  conversationForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const current = activeConversation;
    if (!current) return;
    const body = conversationForm.elements.body.value.trim();
    const file = conversationForm.elements.attachment.files[0] || null;
    const status = document.querySelector("[data-conversation-message]");
    if (!body && !file) { status.textContent = "Добавьте текст или файл."; return; }
    const button = conversationForm.querySelector('button[type="submit"]');
    button.disabled = true; status.textContent = "Отправляем…";
    try {
      await sendConversationMessage(current.type, current.id, body, file);
      const payload = await api(`/conversations/${current.type}/${current.id}`);
      if (activeConversation === current) {
        showConversation(payload.conversation, current);
        conversationForm.reset(); resetConversationAttachment(conversationForm); status.textContent = "Ответ отправлен.";
      }
      await reloadInbox();
    } catch (error) { status.textContent = error.message; } finally { button.disabled = false; }
  });

  studentForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = document.querySelector("[data-dialog-submit]");
    const error = document.querySelector("[data-dialog-message]");
    const id = studentForm.elements.studentId.value;
    submit.disabled = true; error.textContent = "";
    try {
      const payload = await api(id ? `/students/${id}` : "/students", { method: id ? "PATCH" : "POST", body: JSON.stringify({ firstName: studentForm.elements.firstName.value, lastName: studentForm.elements.lastName.value, middleName: studentForm.elements.middleName.value, login: studentForm.elements.login.value }) });
      if (id) students = students.map((student) => student.id === id ? { ...student, ...payload.student } : student);
      else students.unshift(payload.student);
      renderStudents(); renderSettings(); updateFilterOptions(); studentDialog.close();
      if (payload.activationUrl) showLink(payload.activationUrl, "Ссылка для активации", payload.expiresAt);
      if (activeStudentDetails?.student.id === id) await openStudent(id);
    } catch (requestError) { error.textContent = requestError.message; }
    finally { submit.disabled = false; }
  });

  materialList.addEventListener("click", async (event) => {
    const row = event.target.closest("[data-material-id]");
    if (!row) return;
    const material = materials.find((item) => item.id === row.dataset.materialId);
    if (!material) return;
    const edit = event.target.closest("[data-edit-material]");
    if (edit) { openMaterialDialog(material); return; }
    const statusButton = event.target.closest("[data-material-status]");
    if (!statusButton) return;
    const status = statusButton.dataset.materialStatus;
    if (status === "archived" && !window.confirm(`Перенести «${material.title}» в архив?`)) return;
    statusButton.disabled = true;
    document.querySelector("[data-material-message]").textContent = "";
    try {
      const payload = await api(`/materials/${material.id}`, { method: "PATCH", body: JSON.stringify({ ...materialPayload({ elements: {
        title: { value: material.title }, type: { value: material.type }, scope: { value: material.scope },
        sectionId: { value: material.sectionId || "" }, topicId: { value: material.topicId || "" },
        subtitle: { value: material.subtitle || "" }, referenceKey: { value: material.referenceKey || "" },
        contentVersion: { value: material.contentVersion || "" }, status: { value: status }, sortOrder: { value: material.sortOrder },
      } }) }) });
      materials = materials.map((item) => item.id === material.id ? payload.material : item);
      renderMaterials();
      document.querySelector("[data-material-message]").textContent = status === "published" ? "Материал опубликован." : status === "hidden" ? "Материал скрыт." : "Материал перенесён в архив.";
    } catch (error) { document.querySelector("[data-material-message]").textContent = error.message; statusButton.disabled = false; }
  });

  materialForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = materialForm.elements.materialId.value;
    const file = materialForm.elements.file.files[0];
    const metadata = materialPayload();
    const submit = document.querySelector("[data-save-material]");
    const message = document.querySelector("[data-material-form-message]");
    if (!id && !file) { message.textContent = "Выберите файл."; return; }
    submit.disabled = true; message.textContent = "Сохраняем…";
    try {
      if (id) {
        await api(`/materials/${id}`, { method: "PATCH", body: JSON.stringify(metadata) });
        if (file) await uploadMaterial(`/materials/${id}/file`, file, null, "PUT");
      } else {
        await uploadMaterial("/materials/file", file, metadata, "POST");
      }
      materials = (await api("/materials")).materials || [];
      renderMaterials(); materialDialog.close();
      document.querySelector("[data-material-message]").textContent = id ? "Материал обновлён." : "Материал добавлен.";
    } catch (error) { message.textContent = error.message; }
    finally { submit.disabled = false; }
  });

  document.querySelector("[data-copy-link]").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(generatedLink.value); document.querySelector("[data-copy-message]").textContent = "Ссылка скопирована"; }
    catch { generatedLink.select(); document.querySelector("[data-copy-message]").textContent = "Выделили ссылку — скопируйте её"; }
  });

  studyPlanForm.addEventListener("input", () => {
    if (!previewSignature) return;
    previewSignature = null;
    document.querySelector("[data-study-plan-preview-panel]").hidden = true;
    document.querySelector("[data-study-plan-message]").textContent = "Настройки изменены — обновите предварительный расчёт.";
  });
  document.querySelector("[data-study-plan-preview]").addEventListener("click", async () => {
    const status = document.querySelector("[data-study-plan-message]");
    const request = studyPlanRequest;
    try {
      const values = planFormValue();
      const payload = await api(`/students/${activePlanStudent.id}/study-plan/preview`, { method: "POST", body: JSON.stringify(values) });
      const signature = JSON.stringify(values);
      if (!isCurrentStudyPlan(request) || signature !== JSON.stringify(planFormValue())) return;
      previewSignature = signature;
      renderPlanPreview(payload);
      status.textContent = "Расчёт готов. Проверьте даты перед сохранением.";
      document.querySelector("[data-study-plan-preview-panel]").scrollIntoView({ block: "start" });
    } catch (error) {
      if (isCurrentStudyPlan(request)) status.textContent = error.message;
    }
  });
  studyPlanForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.querySelector("[data-study-plan-message]");
    const request = studyPlanRequest;
    if (activeStudyPlan?.plan && !window.confirm("Пересчитать только будущие события? Прошлое и выполненные работы останутся без изменений.")) return;
    const submit = studyPlanForm.querySelector("button[type='submit']"); submit.disabled = true;
    try {
      const payload = await api(`/students/${activePlanStudent.id}/study-plan`, { method: "PUT", body: JSON.stringify(planFormValue()) });
      if (isCurrentStudyPlan(request)) {
        applyStudyPlanForm(payload.plan);
        renderStudyPlanEvents(payload);
        if (payload.summary) renderPlanPreview({ settings: payload.plan, summary: payload.summary });
        previewSignature = JSON.stringify(planFormValue());
        status.textContent = "Учебный план сохранён.";
      }
      refreshPlanViews();
      const refreshed = await api("/students"); students = refreshed.students; renderStudents(); renderSettings(); updateFilterOptions();
    } catch (error) {
      if (isCurrentStudyPlan(request)) status.textContent = error.message;
    } finally {
      if (isCurrentStudyPlan(request)) submit.disabled = false;
    }
  });
  document.querySelector("[data-study-plan-events]").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-event-action]"); if (!button) return;
    const request = studyPlanRequest;
    const row = button.closest("[data-plan-event]"); const body = { action: button.dataset.eventAction };
    if (["move", "set_deadline", "replace"].includes(body.action)) body.date = row.querySelector("input[type='date']").value;
    if (body.action === "cancel" && !window.confirm("Отменить это занятие? Оно останется в истории.")) return;
    button.disabled = true;
    try {
      const payload = await api(`/students/${activePlanStudent.id}/study-plan/events/${row.dataset.planEvent}`, { method: "PATCH", body: JSON.stringify(body) });
      refreshPlanViews();
      if (!isCurrentStudyPlan(request)) return;
      renderStudyPlanEvents(payload); document.querySelector("[data-study-plan-message]").textContent = payload.warnings?.join(" ") || "Расписание обновлено.";
    } catch (error) {
      if (isCurrentStudyPlan(request)) document.querySelector("[data-study-plan-message]").textContent = error.message;
      button.disabled = false;
    }
  });
  document.querySelector("[data-study-plan-recalculate]").addEventListener("click", async (event) => {
    const fromDate = document.getElementById("study-plan-recalculate-date").value;
    if (!fromDate || !window.confirm(`Пересчитать только будущие события начиная с ${fromDate}?`)) return;
    const request = studyPlanRequest;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api(`/students/${activePlanStudent.id}/study-plan/recalculate`, { method: "POST", body: JSON.stringify({ fromDate }) });
      if (!isCurrentStudyPlan(request)) return;
      const payload = await api(`/students/${activePlanStudent.id}/study-plan`);
      if (!isCurrentStudyPlan(request)) return;
      applyStudyPlanForm(payload.plan);
      renderStudyPlanEvents(payload); if (payload.summary) renderPlanPreview({ settings: payload.plan, summary: payload.summary });
      document.querySelector("[data-study-plan-message]").textContent = payload.warnings?.map((warning) => warning.message || warning).join(" ") || "Будущее расписание пересчитано.";
      refreshPlanViews();
    } catch (error) {
      if (isCurrentStudyPlan(request)) document.querySelector("[data-study-plan-message]").textContent = error.message;
    } finally { button.disabled = false; }
  });

  loadWorkspace();
})();
