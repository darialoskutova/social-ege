#!/usr/bin/env swift

import AppKit
import Foundation
import PDFKit
import Vision

struct TopicSource {
    let id: String
    let title: String
    let subject: String
    let lesson: String
    let relativeFile: String
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("\(message)\n".utf8))
    exit(1)
}

func topicSources(from path: String) -> [TopicSource] {
    guard let data = FileManager.default.contents(atPath: path),
          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let sections = root["sections"] as? [[String: Any]] else {
        fail("Cannot read review checklist: \(path)")
    }
    return sections.flatMap { section -> [TopicSource] in
        let subject = section["id"] as? String ?? ""
        return (section["topics"] as? [[String: Any]] ?? []).compactMap { topic in
            guard let id = topic["id"] as? String,
                  let title = topic["title"] as? String,
                  let lesson = topic["lesson"] as? String,
                  let source = topic["source"] as? [String: Any],
                  let relativeFile = source["file"] as? String else { return nil }
            return TopicSource(id: id, title: title, subject: subject, lesson: lesson, relativeFile: relativeFile)
        }
    }
}

func resolveRelativePath(root: URL, relativePath: String) -> URL? {
    var current = root
    for component in relativePath.split(separator: "/").map(String.init) {
        let expected = component.precomposedStringWithCanonicalMapping
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: current.path),
              let actual = names.first(where: { $0.precomposedStringWithCanonicalMapping == expected }) else {
            return nil
        }
        current.appendPathComponent(actual)
    }
    return current
}

func pageImage(_ page: PDFPage) -> CGImage? {
    let bounds = page.bounds(for: .mediaBox)
    let maximumDimension: CGFloat = 2600
    let scale = min(3, maximumDimension / max(bounds.width, bounds.height))
    let size = NSSize(width: max(1, bounds.width * scale), height: max(1, bounds.height * scale))
    let image = page.thumbnail(of: size, for: .mediaBox)
    var rectangle = NSRect(origin: .zero, size: image.size)
    return image.cgImage(forProposedRect: &rectangle, context: nil, hints: nil)
}

func recognize(_ image: CGImage) throws -> String {
    var text = ""
    var requestError: Error?
    let request = VNRecognizeTextRequest { request, error in
        requestError = error
        let observations = request.results as? [VNRecognizedTextObservation] ?? []
        text = observations.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    }
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["ru-RU"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    if let requestError { throw requestError }
    return text
        .replacingOccurrences(of: "[ \\t]+", with: " ", options: .regularExpression)
        .replacingOccurrences(of: "\\n{3,}", with: "\n\n", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
}

func chunks(from value: String, target: Int = 850, overlap: Int = 150) -> [String] {
    let words = value.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    guard !words.isEmpty else { return [] }
    var result: [String] = []
    var start = 0
    while start < words.count {
        var end = start
        var length = 0
        while end < words.count && (length < target || end == start) {
            length += words[end].count + 1
            end += 1
        }
        let chunk = words[start..<end].joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        if !chunk.isEmpty { result.append(chunk) }
        if end == words.count { break }
        var next = end
        var retained = 0
        while next > start + 1 && retained < overlap {
            next -= 1
            retained += words[next].count + 1
        }
        start = next
    }
    return result
}

guard CommandLine.arguments.count == 4 else {
    fail("Usage: build-knowledge-notes.swift REVIEW_JSON SOURCE_ROOT OUTPUT_JSON")
}

let workingDirectory = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
func absoluteURL(_ value: String, isDirectory: Bool = false) -> URL {
    if value.hasPrefix("/") { return URL(fileURLWithPath: value, isDirectory: isDirectory).standardizedFileURL }
    return URL(fileURLWithPath: value, isDirectory: isDirectory, relativeTo: workingDirectory).standardizedFileURL
}
let reviewPath = absoluteURL(CommandLine.arguments[1]).path
let sourceRoot = absoluteURL(CommandLine.arguments[2], isDirectory: true)
let outputPath = absoluteURL(CommandLine.arguments[3])
let topics = topicSources(from: reviewPath)
var outputChunks: [[String: Any]] = []
var pageCount = 0
var missing: [String] = []

for (topicIndex, topic) in topics.enumerated() {
    guard let fileURL = resolveRelativePath(root: sourceRoot, relativePath: topic.relativeFile),
          let document = PDFDocument(url: fileURL) else {
        missing.append(topic.relativeFile)
        continue
    }
    FileHandle.standardError.write(Data("[\(topicIndex + 1)/\(topics.count)] \(topic.id) · \(document.pageCount) pages\n".utf8))
    for pageIndex in 0..<document.pageCount {
        try autoreleasepool {
            guard let page = document.page(at: pageIndex), let image = pageImage(page) else {
                throw NSError(domain: "KnowledgeOCR", code: 1, userInfo: [NSLocalizedDescriptionKey: "Cannot render \(topic.relativeFile), page \(pageIndex + 1)"])
            }
            let text = try recognize(image)
            if text.count < 20 {
                throw NSError(domain: "KnowledgeOCR", code: 2, userInfo: [NSLocalizedDescriptionKey: "OCR text is empty for \(topic.relativeFile), page \(pageIndex + 1)"])
            }
            for (chunkIndex, content) in chunks(from: text).enumerated() {
                outputChunks.append([
                    "id": "\(topic.id):p\(pageIndex + 1):c\(chunkIndex)",
                    "topicId": topic.id,
                    "topicTitle": topic.title,
                    "subject": topic.subject,
                    "lesson": topic.lesson,
                    "page": pageIndex + 1,
                    "chunkIndex": chunkIndex,
                    "content": content,
                ])
            }
            pageCount += 1
        }
    }
}

if !missing.isEmpty { fail("Missing PDF files: \(missing.joined(separator: ", "))") }
let output: [String: Any] = [
    "schemaVersion": 1,
    "source": "OCR of topic note PDFs only",
    "statistics": ["topics": topics.count, "pages": pageCount, "chunks": outputChunks.count],
    "chunks": outputChunks,
]
let data = try JSONSerialization.data(withJSONObject: output, options: [.prettyPrinted, .sortedKeys])
try FileManager.default.createDirectory(at: outputPath.deletingLastPathComponent(), withIntermediateDirectories: true)
try data.write(to: outputPath, options: .atomic)
FileHandle.standardOutput.write(Data("knowledge notes: \(topics.count) topics, \(pageCount) pages, \(outputChunks.count) chunks\n".utf8))
