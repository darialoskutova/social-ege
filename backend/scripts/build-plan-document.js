"use strict";

// Prints the task 24 scoring table (private-data) as a PDF for students.
//   node backend/scripts/build-plan-document.js <private-data/trainer> <output.pdf>
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readSources } = require("./build-trainer-data");

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FONTS = pathToFileURL(path.resolve(__dirname, "../../assets/fonts")).href;
const esc = (value) => String(value).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);
const font = (family, name, weight) => ["cyrillic", "latin"].map((part) => `@font-face { font-family: ${family}; src: url("${FONTS}/${name}-${part}.woff2"); font-weight: ${weight};${part === "latin" ? " unicode-range: U+0000-00FF, U+2000-206F, U+2212;" : " unicode-range: U+0400-04FF, U+2116;"} }`).join("\n");

const wrong = (value) => `<mark>${value}</mark>`;
function subpoints(count, mistake) {
  if (!count) return wrong("нет подпунктов");
  if (count === 2) return `а) б) ${wrong("в) нет")}`;
  return mistake ? `а) б) ${wrong("в) ошибка")} <i>или</i><br>а) б) в) ${wrong("г) ошибка")}` : "а) б) в)";
}

function planDocument({ title, text, legend, head, groups, note }) {
  let number = 0;
  const plan = (points) => `<ol>${points.map(([[, name], kind, count, mistake], index) => `<li><b class="is-${kind}">${index + 1}</b><span>${esc(name)}</span><small>${subpoints(count, mistake)}</small></li>`).join("")}</ol>`;
  const row = (marks) => ([points, why]) => `<tr><td>${number += 1}</td><td>${plan(points)}</td><td>${marks[0]}</td><td>${marks[1]}</td><td>${esc(why)}</td></tr>`;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
${font("Onest", "onest", "400 700")}
${font("Geologica", "geologica", "500 800")}
@page { size: A4; margin: 13mm 12mm 15mm; @bottom-right { content: counter(page) " из " counter(pages); color: #5c6582; font: 9pt Onest; } }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: #2e3859; font: 9.6pt/1.4 Onest, sans-serif; }
h1 { margin: 0 0 2mm; font: 700 19pt/1.15 Geologica, sans-serif; letter-spacing: -.03em; }
p { margin: 0; }
.legend { display: flex; gap: 6mm; margin: 3.5mm 0 4mm; }
.legend span { display: inline-flex; align-items: center; gap: 2mm; }
b[class] { display: inline-grid; flex: none; place-items: center; width: 5.2mm; height: 5.2mm; border-radius: 1.6mm; font-size: 8.6pt; line-height: 1; }
.is-must { background: #566389; color: #fffcf2; }
.is-free { background: #ead79f; }
mark { padding: 0 1.4mm .3mm; border-radius: 1.3mm; background: #f3dccb; color: #5a1525; font-weight: 600; white-space: nowrap; }
table { width: calc(100% - .4mm); border-collapse: collapse; }
thead th { padding: 2mm 2.5mm; background: #566389; color: #fffcf2; font-weight: 600; text-align: left; }
tr { break-inside: avoid; }
td { padding: 2.2mm 2.5mm; border: .3mm solid #d9dbe4; vertical-align: top; }
td:first-child { width: 9mm; color: #5c6582; text-align: center; }
td:nth-child(2) { width: 86mm; }
:is(td, thead th):is(:nth-child(3), :nth-child(4)) { width: 12mm; padding-inline: 1mm; text-align: center; }
td:is(:nth-child(3), :nth-child(4)) { font: 700 13pt/1.2 Geologica, sans-serif; }
.score { break-after: avoid; }
.score th { padding: 1.8mm 2.5mm; border: .3mm solid #d9dbe4; background: #e3e5ec; font: 700 11pt/1.2 Geologica, sans-serif; text-align: left; }
ol { display: grid; gap: 1.2mm; margin: 0; padding: 0; list-style: none; }
li { display: grid; grid-template-columns: 5.2mm 1fr 36mm; gap: 2mm; align-items: baseline; }
small { color: #5c6582; font-size: 9pt; }
i { font-style: normal; }
.note { margin-top: 4mm; color: #5c6582; font-size: 8.6pt; }
</style></head><body><h1>${esc(title)}</h1><p>${esc(text)}</p>
<p class="legend"><span><b class="is-must">1</b>${esc(legend[0])}</span><span><b class="is-free">4</b>${esc(legend[1])}</span><span><mark>а)</mark>${esc(legend[2])}</span></p>
<table><thead><tr><th>№</th>${head.map((name) => `<th>${esc(name)}</th>`).join("")}</tr></thead>
${groups.map(({ score, marks, rows }) => `<tbody><tr class="score"><th colspan="5">${esc(score)}</th></tr>${rows.map(row(marks)).join("")}</tbody>`).join("")}</table>
<p class="note">${esc(note)}</p></body></html>`;
}

if (require.main === module) {
  const [directory, output] = process.argv.slice(2);
  if (!directory || !output) throw new Error("Usage: build-plan-document.js <source directory> <output.pdf>");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "plan-document-"));
  try {
    const page = path.join(folder, "plan.html");
    fs.writeFileSync(page, planDocument(readSources(directory).EGE_PLAN_SCORING));
    execFileSync(CHROME, ["--headless=new", `--user-data-dir=${path.join(folder, "profile")}`, "--allow-file-access-from-files", "--no-pdf-header-footer", "--virtual-time-budget=3000", `--print-to-pdf=${path.resolve(output)}`, pathToFileURL(page).href], { stdio: "ignore", timeout: 40000 });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  console.log(`${path.basename(output)}: ${fs.statSync(output).size} bytes`);
}

module.exports = { planDocument };
