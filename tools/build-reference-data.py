#!/usr/bin/env python3
"""Build the private "Признаки и планы" reference datasets from the two PDFs.

The source PDFs intentionally live outside the repository and outside the web
root.  This script extracts only their text layer.  It never calls a network
service, an LLM, OCR, or another source of educational content.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

import pdfplumber


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE_DIR = ROOT.parent / "private-reference"
DEFAULT_OUTPUT_DIR = ROOT / "backend" / "reference" / "data"
TERMS_FILENAME = "Признаки терминов (по темам).pdf"
PLANS_FILENAME = "Планы (по темам)-2.pdf"
PRIORITIES = {"Самые важные", "Нужно знать"}
SECTION_RE = re.compile(r"^РАЗДЕЛ «(.+)»$")
TOPIC_RE = re.compile(r"^(\d+(?:-\d+)?)\.\s+(.+)$")
POINT_RE = re.compile(r"^(\d+)\.\s*(.*)$")
SUBPOINT_RE = re.compile(r"^([а-яё])\)\s*(.*)$", re.IGNORECASE)
SOURCE_CODE_RE = re.compile(
    r"^(?:[А-ЯЁA-Z]{1,12}\d*/\d+(?:-\d+)?|[А-ЯЁA-Z]{1,12}\d{1,4}|[А-ЯЁA-Z]{1,12}(?:\s+РФ)?|[А-ЯЁA-Z]{1,12}\s+\d{4})$"
)
LATIN_INSIDE_CYRILLIC_RE = re.compile(r"[а-яё][a-z]|[a-z][а-яё]", re.IGNORECASE)


@dataclass(frozen=True)
class PdfLine:
    text: str
    page: int
    all_bold: bool
    any_bold: bool


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stable_id(prefix: str, *parts: str) -> str:
    payload = "\x1f".join(parts).encode("utf-8")
    return f"{prefix}-{hashlib.sha256(payload).hexdigest()[:16]}"


def extract_lines(path: Path) -> tuple[list[PdfLine], int, list[int]]:
    lines: list[PdfLine] = []
    blank_pages: list[int] = []
    with pdfplumber.open(path) as pdf:
        page_count = len(pdf.pages)
        for page_number, page in enumerate(pdf.pages, 1):
            words = page.extract_words(extra_attrs=["fontname", "size"])
            rows: list[tuple[float, list[dict[str, Any]]]] = []
            for word in words:
                top = round(float(word["top"]), 1)
                if not rows or abs(rows[-1][0] - top) > 0.4:
                    rows.append((top, []))
                rows[-1][1].append(word)
            page_lines = 0
            for _top, row_words in rows:
                text = " ".join(str(word["text"]) for word in row_words).strip()
                if not text:
                    continue
                bold_flags = ["Bold" in str(word.get("fontname", "")) for word in row_words]
                lines.append(PdfLine(text, page_number, all(bold_flags), any(bold_flags)))
                page_lines += 1
            if page_lines == 0:
                blank_pages.append(page_number)
    return lines, page_count, blank_pages


def source_codes(text: str) -> list[str]:
    codes: list[str] = []
    for group in re.findall(r"\(([^()]*)\)", text):
        parts = [part.strip() for part in group.split(";")]
        if parts and all(SOURCE_CODE_RE.fullmatch(part) for part in parts):
            codes.extend(parts)
    return list(dict.fromkeys(codes))


def display_text(text: str) -> str:
    """Remove source-only parentheses while retaining the exact raw text separately."""

    def replace(match: re.Match[str]) -> str:
        parts = [part.strip() for part in match.group(1).split(";")]
        return "" if parts and all(SOURCE_CODE_RE.fullmatch(part) for part in parts) else match.group(0)

    rendered = re.sub(r"\(([^()]*)\)", replace, text)
    return re.sub(r"\s+([:;,.])", r"\1", re.sub(r"\s{2,}", " ", rendered)).strip()


def heading_metadata(raw_heading: str) -> str:
    return raw_heading.split(" / ", 1)[1].strip() if " / " in raw_heading else ""


def topic_payload(section: str, topic_number: str, topic_title: str) -> dict[str, str]:
    return {
        "section": section,
        "number": topic_number,
        "title": topic_title,
    }


def parse_terms(lines: Iterable[PdfLine], issues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    section = ""
    topic_number = ""
    topic_title = ""
    priority = ""
    current: dict[str, Any] | None = None
    current_item: dict[str, Any] | None = None
    title_occurrences: dict[tuple[str, str], int] = {}

    for line in lines:
        text = line.text
        section_match = SECTION_RE.fullmatch(text)
        topic_match = TOPIC_RE.fullmatch(text) if line.all_bold else None
        if section_match:
            section = section_match.group(1)
            current = current_item = None
            continue
        if topic_match:
            topic_number, topic_title = topic_match.groups()
            current = current_item = None
            continue
        if text in PRIORITIES:
            priority = text
            current = current_item = None
            continue
        if line.any_bold and not text.startswith("-"):
            title = text.split(" / ", 1)[0].strip()
            occurrence_key = (topic_number, title)
            occurrence = title_occurrences.get(occurrence_key, 0) + 1
            title_occurrences[occurrence_key] = occurrence
            current = {
                "id": stable_id("term", section, topic_number, title, str(occurrence)),
                "title": title,
                "metadata": heading_metadata(text),
                "priority": priority,
                "topic": topic_payload(section, topic_number, topic_title),
                "items": [],
                "sourcePages": [line.page],
                "rawHeading": text,
            }
            entries.append(current)
            current_item = None
            continue
        if text.startswith("-"):
            if current is None:
                issues.append({"type": "orphan_term_item", "page": line.page, "text": text})
                continue
            raw = text[1:].strip()
            current_item = {"rawText": raw, "sourcePages": [line.page]}
            current["items"].append(current_item)
            current["sourcePages"] = sorted(set(current["sourcePages"] + [line.page]))
            continue
        if current_item is not None and current is not None:
            current_item["rawText"] = f"{current_item['rawText']} {text}"
            current_item["sourcePages"] = sorted(set(current_item["sourcePages"] + [line.page]))
            current["sourcePages"] = sorted(set(current["sourcePages"] + [line.page]))
        else:
            issues.append({"type": "orphan_term_line", "page": line.page, "text": text})

    for entry in entries:
        if not entry["items"]:
            issues.append({"type": "term_without_items", "entryId": entry["id"], "title": entry["title"]})
        for item in entry["items"]:
            item["text"] = display_text(item["rawText"])
            item["sourceCodes"] = source_codes(item["rawText"])
    return entries


def parse_plan_heading(raw_heading: str) -> tuple[list[str], str]:
    titles = re.findall(r"«([^»]+)»", raw_heading)
    if not titles and raw_heading.startswith("План «"):
        fallback = raw_heading[len("План «"):].split(" / ", 1)[0].strip().rstrip("»")
        if fallback:
            titles = [fallback]
    metadata = raw_heading.split(" / ", 1)[1].strip() if " / " in raw_heading else ""
    return titles, metadata


def finalize_plan_content(entries: list[dict[str, Any]], issues: list[dict[str, Any]]) -> None:
    for entry in entries:
        if not entry["titles"]:
            issues.append({"type": "plan_without_title", "entryId": entry["id"], "rawHeading": entry["rawHeading"]})
        if not entry["points"]:
            issues.append({"type": "plan_without_points", "entryId": entry["id"], "title": entry["title"]})
        for point in entry["points"]:
            required_marker = "| обязательный пункт"
            raw_without_marker = point["rawText"].replace(required_marker, "").strip()
            point["required"] = required_marker in point["rawText"]
            point["text"] = display_text(raw_without_marker)
            point["sourceCodes"] = source_codes(point["rawText"])
            for subpoint in point["subpoints"]:
                subpoint["text"] = display_text(subpoint["rawText"])
                subpoint["sourceCodes"] = source_codes(subpoint["rawText"])


def parse_plans(lines: list[PdfLine], issues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    section = ""
    topic_number = ""
    topic_title = ""
    priority = ""
    current: dict[str, Any] | None = None
    current_point: dict[str, Any] | None = None
    current_subpoint: dict[str, Any] | None = None
    title_occurrences: dict[tuple[str, str], int] = {}
    index = 0

    while index < len(lines):
        line = lines[index]
        text = line.text
        section_match = SECTION_RE.fullmatch(text)
        topic_match = TOPIC_RE.fullmatch(text) if line.all_bold else None
        if section_match:
            section = section_match.group(1)
            current = current_point = current_subpoint = None
            index += 1
            continue
        if topic_match:
            topic_number, topic_title = topic_match.groups()
            current = current_point = current_subpoint = None
            index += 1
            continue
        if text in PRIORITIES:
            priority = text
            current = current_point = current_subpoint = None
            index += 1
            continue
        if line.all_bold and text.startswith("План "):
            heading_lines = [text]
            heading_pages = [line.page]
            index += 1
            while index < len(lines):
                following = lines[index]
                if not following.all_bold:
                    break
                if (
                    SECTION_RE.fullmatch(following.text)
                    or following.text in PRIORITIES
                    or TOPIC_RE.fullmatch(following.text)
                    or following.text.startswith("План ")
                ):
                    break
                heading_lines.append(following.text)
                heading_pages.append(following.page)
                index += 1
            raw_heading = " ".join(heading_lines)
            titles, metadata = parse_plan_heading(raw_heading)
            canonical = titles[0] if titles else raw_heading.removeprefix("План ").strip()
            occurrence_key = (topic_number, canonical)
            occurrence = title_occurrences.get(occurrence_key, 0) + 1
            title_occurrences[occurrence_key] = occurrence
            current = {
                "id": stable_id("plan", section, topic_number, canonical, str(occurrence)),
                "title": canonical,
                "aliases": titles[1:],
                "titles": titles,
                "metadata": metadata,
                "priority": priority,
                "topic": topic_payload(section, topic_number, topic_title),
                "points": [],
                "sourcePages": sorted(set(heading_pages)),
                "rawHeading": raw_heading,
            }
            entries.append(current)
            current_point = current_subpoint = None
            continue

        point_match = POINT_RE.fullmatch(text)
        subpoint_match = SUBPOINT_RE.fullmatch(text)
        if point_match:
            if current is None:
                issues.append({"type": "orphan_plan_point", "page": line.page, "text": text})
                index += 1
                continue
            current_point = {
                "number": point_match.group(1),
                "rawText": point_match.group(2),
                "subpoints": [],
                "sourcePages": [line.page],
            }
            current["points"].append(current_point)
            current["sourcePages"] = sorted(set(current["sourcePages"] + [line.page]))
            current_subpoint = None
            index += 1
            continue
        if subpoint_match:
            if current_point is None or current is None:
                issues.append({"type": "orphan_plan_subpoint", "page": line.page, "text": text})
                index += 1
                continue
            current_subpoint = {
                "letter": subpoint_match.group(1),
                "rawText": subpoint_match.group(2),
                "sourcePages": [line.page],
            }
            current_point["subpoints"].append(current_subpoint)
            current_point["sourcePages"] = sorted(set(current_point["sourcePages"] + [line.page]))
            current["sourcePages"] = sorted(set(current["sourcePages"] + [line.page]))
            index += 1
            continue
        if current_subpoint is not None and current_point is not None and current is not None:
            current_subpoint["rawText"] = f"{current_subpoint['rawText']} {text}"
            current_subpoint["sourcePages"] = sorted(set(current_subpoint["sourcePages"] + [line.page]))
            current_point["sourcePages"] = sorted(set(current_point["sourcePages"] + [line.page]))
            current["sourcePages"] = sorted(set(current["sourcePages"] + [line.page]))
        elif current_point is not None and current is not None:
            current_point["rawText"] = f"{current_point['rawText']} {text}"
            current_point["sourcePages"] = sorted(set(current_point["sourcePages"] + [line.page]))
            current["sourcePages"] = sorted(set(current["sourcePages"] + [line.page]))
        else:
            issues.append({"type": "orphan_plan_line", "page": line.page, "text": text})
        index += 1

    finalize_plan_content(entries, issues)
    return entries


def suspicious_text_issues(kind: str, entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    for entry in entries:
        strings = [entry["rawHeading"]]
        if kind == "term":
            strings.extend(item["rawText"] for item in entry["items"])
        else:
            for point in entry["points"]:
                strings.append(point["rawText"])
                strings.extend(item["rawText"] for item in point["subpoints"])
        for text in strings:
            if LATIN_INSIDE_CYRILLIC_RE.search(text):
                issues.append({
                    "type": "mixed_alphabet_in_source",
                    "dataset": kind,
                    "entryId": entry["id"],
                    "title": entry["title"],
                    "text": text,
                })
    return issues


def validate(terms: list[dict[str, Any]], plans: list[dict[str, Any]]) -> None:
    ids = [entry["id"] for entry in terms + plans]
    if len(ids) != len(set(ids)):
        raise ValueError("Generated reference IDs are not unique")
    if not terms or not plans:
        raise ValueError("Both reference datasets must contain entries")
    if any(not entry["topic"]["number"] or not entry["topic"]["section"] for entry in terms + plans):
        raise ValueError("Every entry must be associated with a source section and topic")
    if any(not entry["items"] for entry in terms):
        raise ValueError("Every term must contain at least one item")
    if any(not entry["points"] for entry in plans):
        raise ValueError("Every plan must contain at least one point")


def write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build(source_dir: Path, output_dir: Path) -> dict[str, Any]:
    terms_path = source_dir / TERMS_FILENAME
    plans_path = source_dir / PLANS_FILENAME
    for path in (terms_path, plans_path):
        if not path.is_file():
            raise FileNotFoundError(f"Required private source PDF is missing: {path}")

    issues: list[dict[str, Any]] = []
    term_lines, term_pages, term_blank_pages = extract_lines(terms_path)
    plan_lines, plan_pages, plan_blank_pages = extract_lines(plans_path)
    terms = parse_terms(term_lines, issues)
    plans = parse_plans(plan_lines, issues)
    issues.extend(suspicious_text_issues("term", terms))
    issues.extend(suspicious_text_issues("plan", plans))
    if term_blank_pages:
        issues.append({"type": "blank_source_pages", "dataset": "term", "pages": term_blank_pages})
    if plan_blank_pages:
        issues.append({"type": "blank_source_pages", "dataset": "plan", "pages": plan_blank_pages})
    for plan in plans:
        if "«" in plan["rawHeading"] and "»" not in plan["rawHeading"]:
            issues.append({
                "type": "unclosed_quote_in_source",
                "dataset": "plan",
                "entryId": plan["id"],
                "title": plan["title"],
                "rawHeading": plan["rawHeading"],
            })

    validate(terms, plans)
    sources = {
        "terms": {"filename": TERMS_FILENAME, "sha256": sha256(terms_path), "pages": term_pages},
        "plans": {"filename": PLANS_FILENAME, "sha256": sha256(plans_path), "pages": plan_pages},
    }
    write_json(output_dir / "terms.json", {"version": 1, "source": sources["terms"], "entries": terms})
    write_json(output_dir / "plans.json", {"version": 1, "source": sources["plans"], "entries": plans})

    report = {
        "version": 1,
        "method": "Deterministic extraction of the embedded PDF text layer with pdfplumber; no OCR, network, AI, or external content sources.",
        "privateSourceDirectory": "outside the repository and web root (configured at build time)",
        "sourcePdfsPublished": False,
        "sources": sources,
        "statistics": {
            "terms": len(terms),
            "termItems": sum(len(entry["items"]) for entry in terms),
            "plans": len(plans),
            "planPoints": sum(len(entry["points"]) for entry in plans),
            "planSubpoints": sum(len(point["subpoints"]) for entry in plans for point in entry["points"]),
            "sections": len({entry["topic"]["section"] for entry in terms + plans}),
            "topics": len({(entry["topic"]["section"], entry["topic"]["number"]) for entry in terms + plans}),
            "manualReviewIssues": len(issues),
        },
        "manualReview": issues,
    }
    write_json(output_dir / "import-report.json", report)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=DEFAULT_SOURCE_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    args = parser.parse_args()
    report = build(args.source_dir.resolve(), args.output_dir.resolve())
    print(json.dumps(report["statistics"], ensure_ascii=False, indent=2))
    print(f"Wrote reference data to {args.output_dir.resolve()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
