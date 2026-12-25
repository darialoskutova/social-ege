"use strict";

// Shows a student's work inside the panel: photos, PDF and a simplified view of DOCX.
// Student files are untrusted: text goes in through textContent, pictures and PDF
// through blob: URLs with a type chosen here, never taken from the file itself.
(function exposeWorkViewer(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EGE_WORK_VIEWER = api;
}(typeof globalThis === "object" ? globalThis : this, () => {
  const MAX_ENTRY_BYTES = 30 * 1024 * 1024;
  const KINDS = { pdf: "pdf", docx: "docx", jpg: "image", jpeg: "image", png: "image" };
  const IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };

  function extensionOf(name) {
    return /\.([a-z0-9]+)$/i.exec(String(name || ""))?.[1].toLowerCase() || "";
  }

  function fileKind(file) {
    return KINDS[extensionOf(file?.fileName)] || "other";
  }

  function readZipDirectory(buffer) {
    const view = new DataView(buffer);
    let end = -1;
    for (let index = buffer.byteLength - 22; index >= Math.max(0, buffer.byteLength - 65557); index -= 1) {
      if (view.getUint32(index, true) === 0x06054b50) { end = index; break; }
    }
    if (end < 0) throw new Error("not_a_zip");
    const entries = new Map();
    const count = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    for (let index = 0; index < count; index += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("broken_zip");
      const nameLength = view.getUint16(offset + 28, true);
      const name = new TextDecoder().decode(new Uint8Array(buffer, offset + 46, nameLength));
      entries.set(name, {
        method: view.getUint16(offset + 10, true),
        packedSize: view.getUint32(offset + 20, true),
        header: view.getUint32(offset + 42, true),
      });
      offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    return entries;
  }

  async function readZipEntry(buffer, entry) {
    const view = new DataView(buffer);
    const start = entry.header + 30 + view.getUint16(entry.header + 26, true) + view.getUint16(entry.header + 28, true);
    const packed = new Uint8Array(buffer, start, entry.packedSize);
    if (entry.method === 0) return packed;
    if (entry.method !== 8) throw new Error("unsupported_zip");
    const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_ENTRY_BYTES) {
        await reader.cancel();
        throw new Error("zip_entry_too_large");
      }
      chunks.push(value);
    }
    const result = new Uint8Array(size);
    let position = 0;
    for (const chunk of chunks) { result.set(chunk, position); position += chunk.length; }
    return result;
  }

  async function readDocxParts(buffer) {
    const entries = readZipDirectory(buffer);
    const text = async (name) => (entries.has(name)
      ? new TextDecoder().decode(await readZipEntry(buffer, entries.get(name))) : "");
    const documentXml = await text("word/document.xml");
    if (!documentXml) throw new Error("not_a_docx");
    return { documentXml, relationsXml: await text("word/_rels/document.xml.rels"), entries };
  }

  function childNamed(node, name) {
    return [...(node?.children || [])].find((child) => child.localName === name);
  }

  function attribute(node, name) {
    return [...(node?.attributes || [])].find((item) => item.localName === name)?.value;
  }

  function isOn(properties, name) {
    const node = childNamed(properties, name);
    return Boolean(node) && !["0", "false", "none"].includes(attribute(node, "val"));
  }

  async function renderDocx(buffer, keepUrl) {
    const { documentXml, relationsXml, entries } = await readDocxParts(buffer);
    const xml = new DOMParser().parseFromString(documentXml, "application/xml");
    const body = xml.getElementsByTagNameNS("*", "body")[0];
    if (!body) throw new Error("not_a_docx");
    const relations = new Map();
    if (relationsXml) {
      const relationNodes = new DOMParser().parseFromString(relationsXml, "application/xml").getElementsByTagNameNS("*", "Relationship");
      for (const node of relationNodes) relations.set(node.getAttribute("Id"), node.getAttribute("Target") || "");
    }

    async function picture(node, target) {
      const relation = relations.get(attribute(node, "embed")) || "";
      const type = IMAGE_TYPES[extensionOf(relation)];
      const entry = entries.get(relation.startsWith("/") ? relation.slice(1) : `word/${relation}`);
      if (!type || !entry) {
        target.append("[рисунок, откройте файл целиком]");
        return;
      }
      const image = document.createElement("img");
      image.alt = "Рисунок из работы";
      image.src = keepUrl(new Blob([await readZipEntry(buffer, entry)], { type }));
      target.append(image);
    }

    async function inline(node, target) {
      for (const child of node.children) {
        const name = child.localName;
        if (name === "t") target.append(child.textContent);
        else if (name === "tab") target.append("\t");
        else if (name === "br" || name === "cr") target.append(document.createElement("br"));
        else if (name === "blip") await picture(child, target);
        else if (name === "r") {
          const properties = childNamed(child, "rPr");
          const span = document.createElement("span");
          if (isOn(properties, "b")) span.style.fontWeight = "700";
          if (isOn(properties, "i")) span.style.fontStyle = "italic";
          const lines = [isOn(properties, "u") && "underline", isOn(properties, "strike") && "line-through"].filter(Boolean);
          if (lines.length) span.style.textDecoration = lines.join(" ");
          const color = attribute(childNamed(properties, "color"), "val");
          if (/^[0-9a-f]{6}$/i.test(color || "")) span.style.color = `#${color}`;
          if (isOn(properties, "highlight")) span.style.backgroundColor = "#fff1a8";
          await inline(child, span);
          if (span.childNodes.length) target.append(span);
        } else if (name === "txbxContent") await blocks(child, target);
        else if (!["rPr", "pPr", "del", "moveFrom", "Fallback", "instrText"].includes(name)) await inline(child, target);
      }
    }

    async function blocks(node, target) {
      for (const child of node.children) {
        if (child.localName === "p") {
          const properties = childNamed(child, "pPr");
          // A text box may sit inside a paragraph, so a paragraph is a div here.
          const paragraph = document.createElement("div");
          paragraph.className = "docx-paragraph";
          if (childNamed(properties, "numPr")) paragraph.classList.add("is-list");
          if (/heading|title|^[1-9]$/i.test(attribute(childNamed(properties, "pStyle"), "val") || "")) paragraph.classList.add("is-heading");
          await inline(child, paragraph);
          target.append(paragraph);
        } else if (child.localName === "tbl") {
          const table = document.createElement("table");
          for (const row of [...child.children].filter((item) => item.localName === "tr")) {
            const line = table.insertRow();
            for (const source of [...row.children].filter((item) => item.localName === "tc")) {
              const cell = line.insertCell();
              const span = Number(attribute(childNamed(childNamed(source, "tcPr"), "gridSpan"), "val"));
              if (span > 1 && span < 64) cell.colSpan = span;
              await blocks(source, cell);
            }
          }
          target.append(table);
        } else if (["sdt", "sdtContent", "ins", "customXml", "smartTag"].includes(child.localName)) await blocks(child, target);
      }
    }

    const page = document.createElement("div");
    page.className = "docx-page";
    await blocks(body, page);
    return page;
  }

  function button(label) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "action-button";
    node.textContent = label;
    return node;
  }

  function mount(host, files) {
    const urls = new Set();
    let current = 0;
    let run = 0;
    let controller = null;
    const keepUrl = (blob) => {
      const url = URL.createObjectURL(blob);
      urls.add(url);
      return url;
    };
    const forget = () => {
      controller?.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };

    const stage = document.createElement("div");
    stage.className = "work-stage";
    const footer = document.createElement("div");
    footer.className = "work-stage-footer";
    const caption = document.createElement("p");
    const actions = document.createElement("div");
    const previous = button("Назад");
    const next = button("Дальше");
    const download = document.createElement("a");
    download.className = "action-button";
    download.textContent = "Скачать";
    if (files.length > 1) actions.append(previous, next);
    actions.append(download);
    footer.append(caption, actions);
    host.replaceChildren(stage, footer);

    function note(text) {
      const message = document.createElement("p");
      message.className = "table-state";
      message.textContent = text;
      stage.replaceChildren(message);
    }

    async function show(index) {
      const token = run += 1;
      current = index;
      forget();
      const file = files[index];
      const kind = fileKind(file);
      caption.textContent = files.length > 1 ? `Файл ${index + 1} из ${files.length}. ${file.fileName}` : file.fileName;
      previous.disabled = index === 0;
      next.disabled = index === files.length - 1;
      download.hidden = !file.downloadUrl;
      if (file.downloadUrl) download.href = file.downloadUrl;
      stage.className = `work-stage is-${kind}`;
      if (!file.downloadUrl || kind === "other") {
        note("Этот файл здесь не открывается. Скачайте его.");
        return;
      }
      note("Открываем работу…");
      controller = new AbortController();
      try {
        const response = await fetch(file.downloadUrl, { credentials: "same-origin", signal: controller.signal });
        if (!response.ok) throw new Error("download_failed");
        const buffer = await response.arrayBuffer();
        if (token !== run) return;
        if (kind === "docx") {
          const page = await renderDocx(buffer, keepUrl);
          if (token !== run) return;
          stage.replaceChildren(page);
          caption.textContent += ". Оформление упрощено, оригинал можно скачать";
        } else if (kind === "pdf") {
          const frame = document.createElement("iframe");
          frame.title = `Работа ученика: ${file.fileName}`;
          frame.src = `${keepUrl(new Blob([buffer], { type: "application/pdf" }))}#navpanes=0&view=FitH`;
          stage.replaceChildren(frame);
        } else {
          const zoom = document.createElement("button");
          zoom.type = "button";
          zoom.className = "work-photo";
          zoom.setAttribute("aria-label", "Увеличить фото");
          const image = document.createElement("img");
          image.alt = `Фото работы: ${file.fileName}`;
          image.addEventListener("error", () => {
            if (token === run) note("Фото не открылось. Скачайте файл.");
          });
          image.src = keepUrl(new Blob([buffer], { type: IMAGE_TYPES[extensionOf(file.fileName)] }));
          zoom.append(image);
          zoom.addEventListener("click", () => {
            const large = stage.classList.toggle("is-large");
            zoom.setAttribute("aria-label", large ? "Уменьшить фото" : "Увеличить фото");
          });
          stage.replaceChildren(zoom);
        }
      } catch {
        if (token === run) note("Не получилось открыть работу здесь. Попробуйте ещё раз или скачайте файл.");
      }
    }

    previous.addEventListener("click", () => { if (current > 0) void show(current - 1); });
    next.addEventListener("click", () => { if (current < files.length - 1) void show(current + 1); });
    if (files.length) void show(0);
    else {
      note("Файл не загружен.");
      footer.hidden = true;
    }
    return { destroy() { run += 1; forget(); } };
  }

  return { fileKind, mount, readDocxParts };
}));
