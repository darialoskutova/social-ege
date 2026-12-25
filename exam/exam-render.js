// Task texts and figures of an online mock exam. Shared by the exam page and the teacher panel.
(function (root) {
  "use strict";

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]
  ));
  // Texts come from the database as plain text with <b> and <i> only.
  const rich = (value) => escapeHtml(value).replace(/&lt;(\/?[bi])&gt;/g, "<$1>");
  const paragraphs = (list) => (list || []).map((item) => `<p>${rich(item)}</p>`).join("");

  let figureCount = 0;

  const PATTERNS = {
    solid: '<rect width="8" height="8" fill="currentColor"/>',
    light: '<rect width="8" height="8" fill="currentColor" opacity=".28"/>',
    horizontal: '<path d="M0 2h8M0 6h8" stroke="currentColor" stroke-width="2"/>',
    vertical: '<path d="M2 0v8M6 0v8" stroke="currentColor" stroke-width="1.8"/>',
    diagonal: '<path d="M-2 -2l12 12M-2 6l4 4M6 -2l4 4" stroke="currentColor" stroke-width="2.2"/>',
    dashes: '<path d="M1 5l2.4-2.4M5 8l2-2" stroke="currentColor" stroke-width="1.4"/>',
    grid: '<path d="M0 .7h8M.7 0v8M0 4.7h8M4.7 0v8" stroke="currentColor" stroke-width="1"/>',
  };

  function barsMarkup(figure) {
    const id = `figure-${figureCount += 1}`;
    const top = Math.max(50, Math.ceil(Math.max(...figure.series.flatMap((item) => item.values)) / 10) * 10);
    const width = 620;
    const height = 260;
    const left = 58;
    const bottom = height - 34;
    const y = (value) => bottom - (value / top) * (bottom - 12);
    const groupWidth = (width - left - 8) / figure.groups.length;
    const bar = Math.min(46, (groupWidth * 0.8) / figure.series.length);
    const lines = [];
    for (let value = 0; value <= top; value += 10) {
      lines.push(`<line x1="${left}" x2="${width - 8}" y1="${y(value)}" y2="${y(value)}" class="figure-line${value ? "" : " is-base"}"/>
        <text x="${left - 9}" y="${y(value) + 5}" text-anchor="end">${value} ${escapeHtml(figure.unit)}</text>`);
    }
    const bars = figure.groups.map((group, groupIndex) => {
      const start = left + groupWidth * groupIndex + (groupWidth - bar * figure.series.length) / 2;
      return figure.series.map((item, index) => `<rect class="figure-bar" x="${start + bar * index}" y="${y(item.values[groupIndex])}"
          width="${bar}" height="${bottom - y(item.values[groupIndex])}" fill="url(#${id}-${index})"/>`).join("")
        + `<text x="${left + groupWidth * (groupIndex + 0.5)}" y="${height - 10}" text-anchor="middle" class="figure-group">${escapeHtml(group)}</text>`;
    }).join("");
    const pattern = (item, index, prefix) => `<pattern id="${prefix}-${index}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" class="figure-paper"/>${PATTERNS[item.pattern] || PATTERNS.solid}</pattern>`;
    // Screen readers get the same numbers as a list.
    const spoken = figure.groups.map((group, index) => `${group}: ${figure.series.map((item) => `${item.label} ${item.values[index]}${figure.unit}`).join(", ")}`).join(". ");
    return `<figure class="exam-figure"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`Диаграмма. ${spoken}`)}">
        <defs>${figure.series.map((item, index) => pattern(item, index, id)).join("")}</defs>${lines.join("")}${bars}</svg>
      <figcaption>${figure.series.map((item, index) => `<span><svg viewBox="0 0 34 18" aria-hidden="true"><rect class="figure-bar" x=".75" y=".75" width="32.5" height="16.5" fill="url(#${id}-${index})"/></svg>${escapeHtml(item.label)}</span>`).join("")}</figcaption></figure>`;
  }

  // Drawn like the printed task: two positions of one curve and an arrow from the old one to the new one.
  function marketMarkup(figure) {
    const demandMoves = figure.curve === "D";
    const right = figure.shift === 1;
    const down = (x) => `M${x} 52L${x + 126} 192`;
    const up = (x) => `M${x} 192L${x + 126} 52`;
    const nearX = 78;
    const farX = 146;
    const path = demandMoves ? down : up;
    // The middle of the upper part, where the arrow does not touch the other curve.
    const atArrow = (x) => x + (demandMoves ? 23 : 103);
    const from = atArrow(right ? nearX : farX) + (right ? 9 : -9);
    const to = atArrow(right ? farX : nearX) + (right ? -9 : 9);
    const head = right ? -9 : 9;
    const label = (x, isNew) => `<text x="${demandMoves ? x - 4 : x + 132}" y="42" class="figure-letter">${figure.curve}${isNew ? '<tspan dy="5" font-size="12">1</tspan>' : ""}</text>`;
    const spoken = `График. Кривая ${demandMoves ? "спроса" : "предложения"} сместилась ${right ? "вправо" : "влево"}, из ${figure.curve} в ${figure.curve}1.`;
    return `<figure class="exam-figure is-market"><svg viewBox="0 0 330 250" role="img" aria-label="${spoken}">
      <path d="M44 226V20M44 226H314" class="figure-axis"/><path d="M39 28l5-10 5 10M306 221l10 5-10 5" class="figure-axis"/>
      <text x="26" y="30" class="figure-letter">P</text><text x="308" y="247" class="figure-letter">Q</text>
      <path d="${demandMoves ? up(112) : down(112)}" class="figure-curve is-still"/>
      <path d="${path(nearX)}" class="figure-curve"/><path d="${path(farX)}" class="figure-curve"/>
      ${label(nearX, !right)}${label(farX, right)}
      <text x="${demandMoves ? 250 : 252}" y="${demandMoves ? 50 : 206}" class="figure-letter">${demandMoves ? "S" : "D"}</text>
      <path d="M${from} 78H${to}M${to + head} 71L${to} 78l${head} 7" class="figure-arrow"/></svg></figure>`;
  }

  const figureMarkup = (figure) => (!figure ? "" : figure.type === "bars" ? barsMarkup(figure) : marketMarkup(figure));

  // The graph of task 21 stands right after its description, a diagram after the whole condition.
  function conditionMarkup(task) {
    const early = task.figure?.type === "market" ? 1 : task.paras.length;
    return `${paragraphs(task.paras.slice(0, early))}${figureMarkup(task.figure)}${paragraphs(task.paras.slice(early))}${paragraphs(task.after)}`;
  }

  // Both columns side by side, as on paper. `extra(row)` adds the keys or the right digit to a letter.
  function matchTable(task, extra = () => "") {
    const column = (title, items, name, more) => `<section><h3>${escapeHtml(title)}</h3>${items.map((item, index) => `<div class="match-item"><b>${name(index)}</b><span lang="ru">${rich(item)}</span>${more(index)}</div>`).join("")}</section>`;
    // Short names on the right leave more room for the long examples on the left.
    const short = task.right.every((item) => item.length <= 22);
    return `<div class="match-table${short ? " is-short" : ""}">${column(task.leftTitle || "Первый столбец", task.left, (index) => "АБВГД"[index], extra)}${column(task.rightTitle || "Второй столбец", task.right, (index) => index + 1, () => "")}</div>`;
  }

  function plural(count, one, few, many) {
    const last = count % 10;
    const lastTwo = count % 100;
    if (last === 1 && lastTwo !== 11) return one;
    return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
  }
  const points = (count) => `${count} ${plural(count, "балл", "балла", "баллов")}`;

  root.ExamRender = Object.freeze({ conditionMarkup, escapeHtml, matchTable, paragraphs, plural, points, rich });
})(window);
