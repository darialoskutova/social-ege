/* Short game rounds of the student cabinet: topic quizzes and the second part course.
   Question kinds: "pick" (one answer), "many" (collect all), "sort" (cards into groups),
   "judge" (the student marks every item of an answer like an expert). */
(() => {
    "use strict";

    const FACES = {
        think: "картинки/meh.jpg",
        right: "картинки/cutesmile.jpg",
        streak: "картинки/roblox.jpg",
        wrong: "картинки/what.jpg"
    };
    const PRAISE = ["Верно", "Есть!", "Точно", "Так и есть"];
    const esc = (value) => String(value).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);
    const shuffle = (list) => {
        const copy = [...list];
        for (let index = copy.length - 1; index > 0; index -= 1) {
            const other = Math.floor(Math.random() * (index + 1));
            [copy[index], copy[other]] = [copy[other], copy[index]];
        }
        return copy;
    };
    const source = (page) => (page ? `<cite>Методические рекомендации, <span>с. ${esc(page)}</span></cite>` : "");
    const page = (value) => (value ? `<cite>с. ${esc(value)}</cite>` : "");
    /* A plan is written line by line, and its subpoints are moved to the right. */
    const lines = (text) => (Array.isArray(text)
        ? text.map((line) => `<span class="${/^[а-я]\) /.test(line) ? "is-sub" : "is-point"}">${esc(line)}</span>`).join("")
        : esc(text));

    /* Supply and demand picture for task 21: one curve moves, the other stays. */
    const chartBox = ({ curve, to }) => {
        const demand = curve === "D";
        const shift = to === "right" ? 46 : -46;
        const line = (kind, dx) => (kind === "D" ? [70 + dx, 42, 190 + dx, 162] : [70 + dx, 162, 190 + dx, 42]);
        const draw = (kind, dx, className, name) => {
            const [x1, y1, x2, y2] = line(kind, dx);
            return `<path class="${className}" d="M${x1} ${y1}L${x2} ${y2}"/><text x="${x2 + 7}" y="${y2 + (kind === "D" ? 8 : 0)}">${name}</text>`;
        };
        const y = 72;
        const x = (demand ? 100 : 160) + (shift > 0 ? 7 : -7);
        const tip = x + (shift > 0 ? 32 : -32);
        const back = shift > 0 ? -7 : 7;
        const label = `График: кривая ${demand ? "спроса" : "предложения"} сместилась ${to === "right" ? "вправо" : "влево"}, ${demand ? "предложение" : "спрос"} не изменилось`.replace("спрос не изменилось", "спрос не изменился");
        return `<figure class="trainer-chart"><svg viewBox="0 0 280 205" role="img" aria-label="${label}">
            <path class="is-axis" d="M24 16V182H262"/><text x="6" y="22">P</text><text x="258" y="200">Q</text>
            ${draw(demand ? "S" : "D", 0, "is-still", demand ? "S" : "D")}${draw(curve, 0, "is-before", curve)}${draw(curve, shift, "is-after", `${curve}<tspan dy="4" font-size="11">1</tspan>`)}
            <path class="is-arrow" d="M${x} ${y}H${tip}M${tip + back} ${y - 6}L${tip} ${y}L${tip + back} ${y + 6}"/></svg></figure>`;
    };
    const mark = (state) => `data-answer-state="${state ? "correct" : "wrong"}"`;

    function readBest(key) {
        try {
            const best = JSON.parse(localStorage.getItem(key));
            return Number.isInteger(best?.correct) && Number.isInteger(best?.total) ? best : null;
        } catch {
            return null;
        }
    }

    function saveBest(key, result) {
        const best = readBest(key);
        if (best && best.correct >= result.correct && best.total === result.total) return;
        try {
            localStorage.setItem(key, JSON.stringify(result));
        } catch {
            // The round still works when browser storage is unavailable.
        }
    }

    function mount(root, { questions, storageKey = "", finish }) {
        const run = { index: 0, streak: 0, results: [], picked: new Set(), order: [], placed: [], answered: false };
        const current = () => questions[run.index];
        const find = (selector) => root.querySelector(selector);

        function setFace(name) {
            const face = find("[data-trainer-face]");
            face.src = FACES[name];
        }

        function renderKeys() {
            find("[data-trainer-keys]").innerHTML = questions.map((question, index) => {
                const result = run.results[index];
                const state = result === true ? "is-done" : result === false ? "is-weak" : index === run.index ? "is-now" : "";
                const label = result === true ? ", верно" : result === false ? ", ошибка" : "";
                return `<li class="key ${state}"${index === run.index ? ' aria-current="step"' : ""}>${index + 1}<span class="visually-hidden">${label}</span></li>`;
            }).join("");
        }

        /* Four or five narrow columns would break long names in the middle of a word. */
        function groupColumns(groups) {
            if (groups.length < 4) return groups.length;
            const longest = Math.max(...groups.join(" ").split(" ").map((word) => word.length));
            return longest > 13 && groups.length === 4 ? 2 : Math.min(groups.length, longest > 13 || groups.length > 4 ? 3 : 4);
        }

        function answersMarkup(question) {
            if (question.kind === "sort") {
                return `<div class="trainer-card" data-trainer-card></div>
                    <div class="trainer-groups" style="--groups:${groupColumns(question.groups)}">${question.groups.map((group, index) => `<div class="trainer-group">
                        <button class="game-answer" type="button" data-group="${index}">${esc(group)}</button><ul data-group-list="${index}"></ul></div>`).join("")}</div>`;
            }
            if (question.kind === "judge") {
                return `<ol class="trainer-judge">${question.items.map((item, index) => `<li data-judge-item="${index}"><p>${lines(item.text)}</p>
                    <div class="segments" role="group" aria-label="Ответ ${index + 1}"><button type="button" data-judge="${index}:1" aria-pressed="false">Засчитать</button><button type="button" data-judge="${index}:0" aria-pressed="false">Не засчитать</button></div></li>`).join("")}</ol>`;
            }
            const many = question.kind === "many";
            return `<div class="game-answers${many ? " is-many" : ""}">${run.order.map((index) => `<button class="game-answer" type="button" data-option="${index}"${many ? ' aria-pressed="false"' : ""}><span>${lines(question.options[index].text)}</span></button>`).join("")}</div>`;
        }

        function renderQuestion(focus) {
            const question = current();
            run.answered = false;
            run.picked = new Set();
            run.placed = [];
            run.order = (question.options || question.items).map((_, index) => index);
            if (!question.ordered) run.order = shuffle(run.order);
            renderKeys();
            setFace("think");
            find("[data-trainer-body]").innerHTML = `<p class="trainer-label">${esc(question.label)}</p>
                <h2 tabindex="-1" data-trainer-question>${esc(question.question)}</h2>
                ${question.quote ? `<blockquote>${esc(question.quote)}</blockquote>` : ""}${question.chart ? chartBox(question.chart) : ""}
                ${answersMarkup(question)}
                ${["many", "judge"].includes(question.kind) ? '<button class="button" type="button" data-trainer-check disabled>Проверить</button>' : ""}
                <div class="game-feedback" role="status" data-trainer-feedback hidden></div>
                <button class="button game-next" type="button" data-trainer-next hidden>${run.index + 1 === questions.length ? "Показать результат" : "Дальше"}</button>`;
            if (question.kind === "sort") renderCard();
            if (focus) find("[data-trainer-question]").focus({ preventScroll: true });
        }

        function renderCard() {
            const question = current();
            const card = find("[data-trainer-card]");
            const index = run.order[run.placed.length];
            card.innerHTML = index === undefined ? "" : `<small>Карточка ${run.placed.length + 1} из ${question.items.length}</small><strong>${esc(question.items[index].text)}</strong>`;
            card.hidden = index === undefined;
        }

        function settle(isRight, details = "") {
            const question = current();
            run.answered = true;
            run.results[run.index] = isRight;
            run.streak = isRight ? run.streak + 1 : 0;
            setFace(!isRight ? "wrong" : run.streak >= 3 ? "streak" : "right");
            const title = !isRight ? question.missTitle || "Неверно" : run.streak >= 3 ? `${run.streak} подряд` : PRAISE[run.index % PRAISE.length];
            const feedback = find("[data-trainer-feedback]");
            feedback.innerHTML = `<strong>${title}</strong><p>${esc(question.why || question.repeat)}</p>${details}${source(question.page)}`;
            feedback.dataset.answerState = isRight ? "correct" : "wrong";
            feedback.hidden = false;
            root.querySelectorAll("[data-option], [data-group], [data-judge], [data-trainer-check]").forEach((button) => { button.disabled = true; });
            find("[data-trainer-check]")?.remove();
            renderKeys();
            const next = find("[data-trainer-next]");
            next.hidden = false;
            next.focus({ preventScroll: true });
            next.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }

        function settleOptions() {
            const question = current();
            let isRight = true;
            root.querySelectorAll("[data-option]").forEach((button) => {
                const index = Number(button.dataset.option);
                const option = question.options[index];
                const picked = run.picked.has(index);
                if (picked !== Boolean(option.right)) isRight = false;
                button.classList.remove("is-selected");
                if (option.right || picked) button.dataset.answerState = option.right ? "correct" : "wrong";
                if (option.why) button.insertAdjacentHTML("beforeend", `<small>${esc(option.why)}${source(option.page)}</small>`);
                else if (option.right && !picked) button.insertAdjacentHTML("beforeend", "<small>Верный ответ</small>");
            });
            settle(isRight);
        }

        function placeCard(group) {
            const question = current();
            const item = question.items[run.order[run.placed.length]];
            const isRight = item.group === group;
            run.placed.push(isRight);
            find(`[data-group-list="${item.group}"]`).insertAdjacentHTML("beforeend", `<li ${mark(isRight)}>${esc(item.text)}${isRight ? "" : `<span class="visually-hidden">, твой ответ: ${esc(question.groups[group])}</span>`}</li>`);
            setFace(isRight ? "right" : "wrong");
            renderCard();
            if (run.placed.length < question.items.length) return;
            const missed = run.placed.filter((value) => !value).length;
            settle(!missed, missed ? `<p>Не на своём месте оказалось: ${missed} из ${question.items.length}.</p>` : "");
        }

        function settleJudge() {
            const question = current();
            const verdicts = [];
            question.items.forEach((item, index) => {
                const row = find(`[data-judge-item="${index}"]`);
                const picked = row.querySelector('[aria-pressed="true"]').dataset.judge.endsWith(":1");
                verdicts.push(picked === Boolean(item.right));
                row.dataset.answerState = item.right ? "correct" : "wrong";
                row.insertAdjacentHTML("beforeend", `<small><b>${item.right ? "Засчитан" : "Не засчитан"}.</b> ${esc(item.why)}${source(item.page)}</small>`);
            });
            settle(verdicts.every(Boolean));
        }

        function renderFinish() {
            const correct = run.results.filter(Boolean).length;
            const total = questions.length;
            const previous = storageKey ? readBest(storageKey) : null;
            if (storageKey) saveBest(storageKey, { correct, total });
            const missed = questions.filter((_, index) => !run.results[index]);
            const view = finish(correct, total);
            root.innerHTML = `<div class="trainer-finish"><img src="${view.image}" alt=""><div>
                    <p class="trainer-score"><b>${correct}</b> из ${total}</p><h2 tabindex="-1" data-trainer-question>${esc(view.title)}</h2><p>${esc(view.text)}</p>
                    ${previous ? `<p class="muted">Лучший результат до этого: ${previous.correct} из ${previous.total}</p>` : ""}
                    <div class="row-actions">${view.actions || ""}<button class="button button--light" type="button" data-trainer-restart>Ещё раз</button></div></div></div>
                ${missed.length ? `<section class="trainer-missed"><h3>Что повторить</h3><ul>${missed.map((question) => `<li><strong>${esc(question.label)}</strong><span>${esc(question.repeat || question.why)}</span></li>`).join("")}</ul></section>` : ""}`;
            find("[data-trainer-question]").focus({ preventScroll: true });
            root.scrollIntoView({ block: "nearest" });
        }

        function start(focus) {
            Object.assign(run, { index: 0, streak: 0, results: [] });
            root.innerHTML = `<header class="trainer-head"><ol class="trainer-keys" data-trainer-keys aria-label="Вопросы"></ol><img alt="" data-trainer-face></header><div data-trainer-body></div>`;
            renderQuestion(focus);
        }

        root.onclick = (event) => {
            const button = event.target.closest("button");
            if (!button || button.disabled) return;
            const { option, group, judge } = button.dataset;
            if ("trainerRestart" in button.dataset) start(true);
            else if ("trainerNext" in button.dataset) {
                run.index += 1;
                if (run.index < questions.length) renderQuestion(true);
                else renderFinish();
            } else if (run.answered) return;
            else if (option !== undefined) {
                const index = Number(option);
                if (current().kind !== "many") {
                    run.picked.add(index);
                    settleOptions();
                    return;
                }
                if (!run.picked.delete(index)) run.picked.add(index);
                button.classList.toggle("is-selected", run.picked.has(index));
                button.setAttribute("aria-pressed", String(run.picked.has(index)));
                find("[data-trainer-check]").disabled = !run.picked.size;
            } else if (group !== undefined) placeCard(Number(group));
            else if (judge) {
                button.parentElement.querySelectorAll("button").forEach((other) => {
                    other.classList.toggle("is-active", other === button);
                    other.setAttribute("aria-pressed", String(other === button));
                });
                find("[data-trainer-check]").disabled = root.querySelectorAll('[data-judge][aria-pressed="true"]').length < current().items.length;
            } else if ("trainerCheck" in button.dataset) {
                if (current().kind === "judge") settleJudge();
                else settleOptions();
            }
        };
        start(false);
    }

    window.EGE_TRAINER = { mount, readBest };

    const points = (count) => `${count} ${count === 1 ? "балл" : count < 5 ? "балла" : "баллов"}`;

    function renderHub(root, keyFor) {
        const course = window.EGE_SECOND_PART_COURSE;
        const tasks = (course?.tasks || []).map((task) => {
            const best = task.questions && readBest(keyFor(`task${task.number}`));
            const state = !task.questions ? "Готовится" : best ? `Практика: ${best.correct} из ${best.total}` : "Теория, примеры, практика";
            const tone = !task.questions ? "" : !best ? "is-now" : best.correct / best.total >= .6 ? "is-done" : "is-weak";
            return `<button class="panel course-task" type="button" data-course-task="${task.number}"${task.questions ? "" : " disabled"}>
                    <span class="key ${tone}">${task.number}</span><span><strong>${esc(task.title)}</strong><small>${points(task.points)}. ${state}</small></span></button>`;
        });
        root.innerHTML = `<header class="section-hero section-hero--wine"><div><button class="back-button" type="button" data-back><span class="key" aria-hidden="true">←</span>Назад</button>
                <h1>Вторая часть</h1><p>Как эксперт читает твой ответ: что он засчитает, а что нет. Сначала теория, потом примеры и практика.</p></div><img src="assets/drawn/checked.svg" alt=""></header>
            ${course ? `<div class="course-tasks">${tasks.join("")}</div>${sourceNote()}`
        : '<section class="panel" role="status"><h2>Курс не загрузился</h2><p>Проверь интернет и обнови страницу.</p></section>'}`;
    }

    function sourceNote() {
        const course = window.EGE_SECOND_PART_COURSE;
        return `<p class="course-source">${esc(course.about)} <a href="${course.source}" target="_blank" rel="noopener noreferrer">Открыть рекомендации ФИПИ</a></p>`;
    }

    /* The answer is shown the way it is written on the exam blank. Examples add a comment to every row. */
    const blankRows = (rows) => `<ol>${rows.map(([mark, text, note, sublines]) => `
            <li><i>${esc(mark)}</i><p>${esc(text)}${sublines ? sublines.map((line) => `<span class="${/^[а-я]\) /.test(line) ? "is-sub" : "is-next"}">${esc(line)}</span>`).join("") : ""}</p>${note ? `<small>${esc(note)}</small>` : ""}</li>`).join("")}</ol>`;
    const blank = (number, rows, className = "") => `<div class="course-blank ${className}"><header><b>Бланк ответов № 2</b><span>${number}</span></header>${blankRows(rows)}</div>`;

    const cards = (items) => `<ul class="course-rules${items.length % 3 ? " is-four" : ""}">${items.map(([title, text]) => `<li><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join("")}</ul>`;

    function guideMarkup({ title, text, items }) {
        return `<section class="panel"><h2>${esc(title)}</h2>${text ? `<p class="course-text">${esc(text)}</p>` : ""}${cards(items)}</section>`;
    }

    function termsMarkup(terms) {
        const list = (words) => `<ul>${words.map((word) => `<li>${esc(word)}</li>`).join("")}</ul>`;
        return `<section class="panel"><h2>${esc(terms.title)}</h2><p class="course-text">${esc(terms.text)}</p>
                <div class="course-terms">${terms.ready.map((term) => `<article><h3>${esc(term.name)}</h3>${list(term.must)}
                    ${term.more ? `<p><b>Ещё можно назвать:</b> ${esc(term.more.join(", "))}.</p>` : ""}${term.note ? `<p>${esc(term.note)}</p>` : ""}${source(term.page)}</article>`).join("")}</div></section>
            <section class="panel"><h2>${esc(terms.wordsTitle)}</h2><p class="course-text">${esc(terms.wordsText)}</p>
                <dl class="course-words">${terms.words.map(([title, words]) => `<div><dt>${esc(title)}</dt><dd>${esc(words)}</dd></div>`).join("")}</dl></section>`;
    }

    /* The scoring table: every plan is written point by point, with its subpoints on the same line. */
    function schemesMarkup({ title, text, legend, head, groups }) {
        const wrong = (value) => `<mark>${value}</mark>`;
        const subpoints = (count, mistake) => {
            if (!count) return wrong("нет подпунктов");
            if (count === 2) return `а) б) ${wrong("в) нет")}`;
            return mistake ? `а) б) ${wrong("в) ошибка")}<i>или</i>а) б) в) ${wrong("г) ошибка")}` : "а) б) в)";
        };
        const plan = (points) => `<ol>${points.map(([[name, short], kind, count, mistake], index) => `<li><b class="is-${kind}">${index + 1}</b><span><span>${esc(name)}</span><span>${esc(short)}</span></span><small>${subpoints(count, mistake)}</small></li>`).join("")}</ol>`;
        let number = 0;
        return `<section class="panel course-schemes"><h2>${esc(title)}</h2><p class="course-text">${esc(text)}</p>
            <p class="course-legend"><span><b class="is-must">1</b>${esc(legend[0])}</span><span><b class="is-free">4</b>${esc(legend[1])}</span><span><mark>а)</mark>${esc(legend[2])}</span></p>
            <table><thead><tr><th scope="col">№</th>${head.map((name) => `<th scope="col">${esc(name)}</th>`).join("")}</tr></thead>
            ${groups.map(({ score, marks, rows }) => `<tbody><tr class="course-schemes-score"><th colspan="5" scope="rowgroup">${esc(score)}</th></tr>
                ${rows.map(([points, why]) => `<tr><td>${number += 1}</td><td>${plan(points)}</td><td data-name="${esc(head[1])}">${marks[0]}</td><td data-name="${esc(head[2])}">${marks[1]}</td><td>${esc(why)}</td></tr>`).join("")}</tbody>`).join("")}</table></section>`;
    }

    function constitutionMarkup({ title, text, groups }) {
        return `<section class="panel course-law"><h2>${esc(title)}</h2><p class="course-text">${esc(text)}</p>
            <input type="search" placeholder="Например, светское государство" aria-label="Найти тему или статью" autocomplete="off" data-law-search>
            <p class="muted" role="status" data-law-empty hidden>Такой темы нет. Попробуй написать одно слово, например «труд».</p>
            ${groups.map((group) => `<div data-law-group><h3>${esc(group.title)}</h3>${group.topics.map(([name, when, items, note]) => `<details data-law-topic>
                <summary><strong>${esc(name)}</strong>${when ? `<small>${esc(when)}</small>` : ""}</summary>
                <ol>${items.map(([line, article]) => `<li>${esc(line)} <cite>ст. ${esc(article)}</cite></li>`).join("")}</ol>${note ? `<p>${esc(note)}</p>` : ""}</details>`).join("")}</div>`).join("")}</section>
            <button class="button course-next" type="button" data-course-tab="examples">К примерам</button>`;
    }

    /* Long words lose their ending, so «светского» finds «светское». */
    function searchLaw(root) {
        const words = root.querySelector("[data-law-search]").value.toLowerCase().replaceAll("ё", "е").split(/\s+/).filter(Boolean)
            .map((word) => (word.length > 5 ? word.slice(0, -2) : word));
        const found = [];
        root.querySelectorAll("[data-law-topic]").forEach((topic) => {
            const text = topic.textContent.toLowerCase().replaceAll("ё", "е");
            topic.hidden = !words.every((word) => text.includes(word));
            topic.open = false;
            if (!topic.hidden) found.push(topic);
        });
        if (words.length && found.length <= 3) found.forEach((topic) => { topic.open = true; });
        root.querySelectorAll("[data-law-group]").forEach((group) => { group.hidden = !group.querySelector("[data-law-topic]:not([hidden])"); });
        root.querySelector("[data-law-empty]").hidden = found.length > 0;
    }

    function gradedMarkup(block) {
        return `<section class="panel course-graded"><h2>${esc(block.title)}</h2>${block.note ? `<p class="course-text">${esc(block.note)}</p>` : ""}
            ${block.quote ? `<p class="course-quote">${esc(block.quote)}</p>` : ""}<div class="course-example-task">${block.chart ? chartBox(block.chart) : ""}<p><b>Задание</b>${esc(block.task)}</p></div>
            ${block.answers.map((answer) => `<article><strong>${esc(answer.score)}</strong><div class="course-blank">${blankRows(answer.rows)}</div><p>${esc(answer.why)}${source(answer.page)}</p></article>`).join("")}</section>`;
    }

    /* The hardest tasks open with the answer scheme, advice for doubtful cases and the traps. */
    function hacksMarkup(task) {
        const { form, formNote, choice, traps, page: where } = task.hacks;
        const { formula } = task.theory;
        return `<h2 class="course-part">Лайфхаки</h2>
            <section class="panel"><h2>Схема ответа</h2>
                ${formula ? `<p class="course-formula">${formula.map((part) => `<span>${esc(part)}</span>`).join("")}</p>` : ""}
                ${blank(task.number, form, "has-notes")}${formNote ? `<p class="course-form-note">${esc(formNote[0])}</p>` : ""}</section>
            <section class="panel course-choice"><h2>Если сомневаешься</h2>
                <table><thead><tr><th scope="col">Ситуация</th><th scope="col">Что делать</th><th scope="col">Почему</th></tr></thead>
                    <tbody>${choice.map(([when, action, why]) => `<tr><td>${esc(when)}</td><td>${esc(action)}</td><td>${esc(why)}</td></tr>`).join("")}</tbody></table></section>
            <section class="panel course-traps"><h2>Подводные камни</h2><ul>${traps.map(([title, text, cost]) => `<li><h3>${esc(title)}</h3><mark>${esc(cost)}</mark><p>${esc(text)}</p></li>`).join("")}</ul>${source(where)}</section>
            <h2 class="course-part">Подробная теория</h2>`;
    }

    function theoryMarkup(task) {
        const { theory } = task;
        const steps = `<section class="panel${task.hacks ? " is-wide" : ""}"><h2>Порядок работы</h2><ol class="course-steps">${theory.steps.map(([text, where], index) => `<li><span class="key">${index + 1}</span><p>${esc(text)} ${page(where)}</p></li>`).join("")}</ol></section>`;
        return `${task.hacks ? hacksMarkup(task) : ""}<section class="panel course-about"><h2>${esc(task.lead)}</h2><p>${esc(theory.about)}${source(theory.aboutPage)}</p>${task.stat ? `<p>${esc(task.stat)}</p>` : ""}</section>
            ${task.hacks ? steps : `<div class="course-how">
                ${steps}
                <section class="panel"><h2>Как записать ответ</h2>
                    ${theory.formula ? `<p class="course-formula">${theory.formula.map((part) => `<span>${esc(part)}</span>`).join("")}</p>` : ""}
                    ${blank(task.number, theory.form.map(([mark, text, sublines]) => [mark, text, "", sublines]))}
                    ${theory.formNote ? `<p class="course-form-note">${esc(theory.formNote[0])}${source(theory.formNote[1])}</p>` : ""}</section>
            </div>`}
            ${theory.charts ? `<section class="panel"><h2>Четыре возможные ситуации</h2><ul class="course-charts">${theory.charts.map(([curve, to, cause, price]) => `<li>${chartBox({ curve, to })}<strong>${esc(cause)}</strong><span>${esc(price)}</span></li>`).join("")}</ul>${source(theory.chartsPage)}</section>` : ""}
            ${theory.lists ? `<section class="panel"><h2>${esc(theory.lists.title)}</h2><div class="course-lists">${theory.lists.items.map(([title, text]) => `<div><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`).join("")}</div>${source(theory.lists.page)}</section>` : ""}
            <section class="panel"><h2>Что проверяет эксперт</h2><ul class="course-rules${task.parts.length === 4 ? " is-four" : ""}">${task.parts.map((part) => `<li><h3>${esc(part.title)}</h3><p>${esc(part.text)} ${page(part.page)}</p></li>`).join("")}</ul></section>
            ${(task.guide || []).map(guideMarkup).join("")}${task.terms ? termsMarkup(task.terms) : ""}${task.schemes ? schemesMarkup(task.schemes) : ""}
            <div class="course-how is-even">
                <section class="panel course-score"><h2>Сколько поставят</h2><ul>${task.score.map(([text, value]) => `<li><span class="key is-white">${value}</span>${esc(text)}</li>`).join("")}</ul>
                    <p>${esc(task.extra.text)}${source(task.extra.page)}</p></section>
                <section class="panel course-check"><h2>Проверь перед сдачей</h2><ul>${theory.check.map((text) => `<li>${esc(text)}</li>`).join("")}</ul></section>
            </div>
            ${task.constitution ? '<button class="button course-next" type="button" data-course-tab="law">К статьям Конституции</button>' : '<button class="button course-next" type="button" data-course-tab="examples">К примерам</button>'}${sourceNote()}`;
    }

    function examplesMarkup(task) {
        return `${task.examples.map((example, index) => `<details class="panel course-example"${index ? "" : " open"}><summary><h2>${esc(example.title)}</h2></summary>
                ${example.quote ? `<p class="course-quote">${esc(example.quote)}</p>` : ""}<div class="course-example-task">${example.chart ? chartBox(example.chart) : ""}<p><b>Задание</b>${esc(example.task)}</p></div>
                ${blank(task.number, example.answer, "has-notes")}${source(example.page)}</details>`).join("")}
            ${(task.graded || []).map(gradedMarkup).join("")}
            <section class="panel course-pairs"><h2>Сравни ответы</h2>
                ${task.pairs.map((pair) => `<article><div class="is-bad"><b>Не засчитают</b><p>${lines(pair.bad)}</p></div><div class="is-good"><b>Засчитают</b><p>${lines(pair.good)}</p></div><p>${esc(pair.why)}${source(pair.page)}</p></article>`).join("")}</section>
            <button class="button course-next" type="button" data-course-tab="practice">К практике</button>${sourceNote()}`;
    }

    function renderLesson(root, number, keyFor) {
        const task = window.EGE_SECOND_PART_COURSE?.tasks.find((item) => item.number === number);
        if (!task?.questions) return false;
        const tabs = [["theory", "Теория"], ...(task.constitution ? [["law", "Статьи"]] : []), ["examples", "Примеры"], ["practice", "Практика"]];
        root.innerHTML = `<header class="lesson-hero course-hero"><div class="lesson-hero-copy"><button class="back-button" type="button" data-back><span class="key" aria-hidden="true">←</span>Назад</button>
                <p>${points(task.points)}</p><h1>Задание ${task.number}. ${esc(task.title)}</h1>
                <div class="lesson-tabs" role="tablist" aria-label="Части урока">${tabs.map(([name, label], index) => `<button class="${index ? "" : "is-active"}" type="button" role="tab" aria-selected="${!index}" data-course-tab="${name}">${label}</button>`).join("")}</div></div>
                <img src="assets/drawn/checked.svg" alt=""></header>
            <div class="lesson-panel" data-course-panel="theory">${theoryMarkup(task)}</div>
            ${task.constitution ? `<div class="lesson-panel" data-course-panel="law" hidden>${constitutionMarkup(task.constitution)}</div>` : ""}
            <div class="lesson-panel" data-course-panel="examples" hidden>${examplesMarkup(task)}</div>
            <div class="lesson-panel" data-course-panel="practice" hidden><article class="panel trainer" data-course-trainer></article></div>`;
        const show = (name) => {
            root.querySelectorAll("[data-course-panel]").forEach((panel) => { panel.hidden = panel.dataset.coursePanel !== name; });
            root.querySelectorAll('[role="tab"]').forEach((tab) => {
                const active = tab.dataset.courseTab === name;
                tab.classList.toggle("is-active", active);
                tab.setAttribute("aria-selected", String(active));
            });
            window.scrollTo(0, 0);
        };
        mount(root.querySelector("[data-course-trainer]"), {
            questions: task.questions,
            storageKey: keyFor(`task${task.number}`),
            finish: (correct, total) => {
                const actions = '<button class="button" type="button" data-course-tab="theory">К теории</button>';
                if (correct === total) return { image: "assets/stickers/mood-happy.png", title: "Всё верно", text: "Ты видишь, за что снимают баллы. Проверяй так же свои ответы." };
                if (correct / total >= .6) return { image: "assets/stickers/mood-so-so.png", title: "Хороший результат", text: "Повтори в теории то, в чём были ошибки.", actions };
                return { image: "assets/stickers/mood-sad.png", title: "Перечитай теорию", text: "Ошибок пока много. Посмотри теорию и примеры ещё раз, потом пройди практику заново.", actions };
            }
        });
        root.querySelector("[data-law-search]")?.addEventListener("input", () => searchLaw(root));
        root.querySelectorAll("[data-course-panel], .lesson-tabs").forEach((part) => part.addEventListener("click", (event) => {
            const tab = event.target.closest("[data-course-tab]");
            if (tab) show(tab.dataset.courseTab);
        }));
        return true;
    }

    window.EGE_COURSE = { renderHub, renderLesson };
})();
