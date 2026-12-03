import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// Usage: draft-visual PNG WINDOW_X WINDOW_Y WINDOW_W WINDOW_H COMPOSER_X COMPOSER_Y COMPOSER_W COMPOSER_H expected-draft [TEXT [TITLE]]
let arguments = Array(CommandLine.arguments.dropFirst())
let expected = Array(arguments.count >= 11 ? arguments[10] : "你好，最近怎样")
let shortComposition = ["n", "ni"].contains(String(expected))

struct Rect: Encodable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    init(_ rect: CGRect) {
        (x, y, width, height) = (rect.minX, rect.minY, rect.width, rect.height)
    }
}

struct Witness: Encodable {
    let text: String
    let source: String
    let normalizedImageRect: Rect
    let insideComposer: Bool
    let corroboratedByComposerCrop: Bool?
}

struct Report: Encodable {
    var ok = false
    var error: String?
    let mode = "expected-draft"
    let expectedText = String(expected)
    var imagePixels: Rect?
    var windowScreenPoints: Rect?
    var composerScreenPoints: Rect?
    var composerNormalizedImageRect: Rect?
    var witnesses: [Witness] = []
    var recognizedText: [String: [String]] = [:]
    var composerRecognitionPass: String?
    var expectedWindowTitle: String?
    var windowCorroboratedShortComposition: Bool?
}

struct Fragment {
    let candidate: VNRecognizedText
    let box: CGRect
    let indices: [String.Index]
    let characters: [Character]

    init?(_ observation: VNRecognizedTextObservation) {
        guard let candidate = observation.topCandidates(1).first else { return nil }
        self.candidate = candidate
        box = observation.boundingBox
        indices = candidate.string.indices.filter { !candidate.string[$0].isWhitespace }
        characters = indices.map { candidate.string[$0] }
        if characters.isEmpty { return nil }
    }

    func bounds(_ range: Range<Int>) -> CGRect {
        let text = candidate.string
        let start = indices[range.lowerBound]
        let end = text.index(after: indices[range.upperBound - 1])
        return (try? candidate.boundingBox(for: start..<end))?.boundingBox ?? box
    }
}

// Join neighboring OCR fragments on the same visual line only. Keep punctuation exact.
func matches(in fragments: [Fragment]) -> [CGRect] {
    if shortComposition {
        // Vision returns the marked text as its own observation in this fixture.
        return fragments.filter { $0.characters == expected }.map(\.box)
    }
    let ordered = fragments.sorted { $0.box.minX < $1.box.minX }
    return ordered.indices.flatMap { index -> [CGRect] in
        let first = ordered[index]
        let following = ordered.dropFirst(index + 1).filter { next in
            abs(next.box.midY - first.box.midY) <= min(next.box.height, first.box.height) / 2
        }
        return first.characters.indices.compactMap { start in
            var current = first
            var cursor = start
            var neighbors = following.makeIterator()
            var rangeStart = start
            var bounds = CGRect.null
            for character in expected {
                if cursor == current.characters.count {
                    bounds = bounds.union(current.bounds(rangeStart..<cursor))
                    let prior = current.box
                    var next = neighbors.next()
                    while let candidate = next, candidate.box.midX <= prior.maxX {
                        next = neighbors.next()
                    }
                    guard let next,
                        next.box.minX - prior.maxX <= max(next.box.height, prior.height) else { return nil }
                    current = next
                    cursor = 0
                    rangeStart = 0
                }
                guard current.characters[cursor] == character else { return nil }
                cursor += 1
            }
            return bounds.union(current.bounds(rangeStart..<cursor))
        }
    }
}

// Report image-relative rectangles with a top-left origin, like the screen inputs.
func normalized(_ rect: CGRect, in image: CGRect) -> CGRect {
    CGRect(x: rect.minX / image.width, y: rect.minY / image.height,
           width: rect.width / image.width, height: rect.height / image.height)
}

func recognize(_ image: CGImage, region: CGRect, imagePixels: CGRect, text: inout [String],
               compositionCrop: Bool = false) throws -> [CGRect] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = compositionCrop ? ["en-US"] : ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = !compositionCrop
    try VNImageRequestHandler(cgImage: image, orientation: .up).perform([request])
    let observations = request.results ?? []
    text = observations.compactMap { $0.topCandidates(1).first?.string }
    let boxes = expected.isEmpty ? observations.map(\.boundingBox) : matches(in: observations.compactMap(Fragment.init))
    return boxes.compactMap { box in
        // Vision uses a bottom-left origin in the recognized image or crop.
        let visible = CGRect(x: region.minX + box.minX * region.width,
                             y: region.minY + (1 - box.maxY) * region.height,
                             width: box.width * region.width, height: box.height * region.height)
            .intersection(region)
        return visible.isEmpty ? nil : normalized(visible, in: imagePixels)
    }
}

func paddedCompositionCrop(_ image: CGImage, scale: Int, padding: Int) -> CGImage? {
    guard let context = CGContext(data: nil, width: image.width * scale + padding * 2,
                                  height: image.height * scale + padding * 2, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    context.setFillColor(CGColor(gray: 0.98, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
    context.draw(image, in: CGRect(x: padding, y: padding, width: image.width * scale, height: image.height * scale))
    return context.makeImage()
}

func sameLocation(_ first: CGRect, _ second: CGRect) -> Bool {
    let overlap = first.intersection(second)
    guard !overlap.isEmpty else { return false }
    let overlapArea = overlap.width * overlap.height
    let combinedArea = first.width * first.height + second.width * second.height - overlapArea
    return overlapArea / combinedArea >= 0.8
}

func screenRect(_ values: ArraySlice<Double>) -> CGRect? {
    let coordinates = Array(values)
    let (x, y, width, height) = (coordinates[0], coordinates[1], coordinates[2], coordinates[3])
    guard coordinates.allSatisfy(\.isFinite), width > 0, height > 0,
          (x + width).isFinite, (y + height).isFinite else { return nil }
    return CGRect(x: x, y: y, width: width, height: height)
}

func verify(_ args: [String], report: inout Report) -> String? {
    guard (10...12).contains(args.count), ["expected-draft", "draft"].contains(args[9]) else { return "usage" }
    report.expectedWindowTitle = args.count == 12 ? args[11] : nil
    let coordinates = args[1...8].compactMap(Double.init)
    guard coordinates.count == 8, let window = screenRect(coordinates[0..<4]),
          let composer = screenRect(coordinates[4..<8]), window.contains(composer),
          window != composer else { return "invalid_screen_geometry" }
    report.windowScreenPoints = Rect(window)
    report.composerScreenPoints = Rect(composer)

    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[0]) as CFURL, nil),
          CGImageSourceGetType(source) == UTType.png.identifier as CFString,
          CGImageSourceGetCount(source) == 1,
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return "invalid_png" }
    let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any]
    guard (properties?[kCGImagePropertyOrientation as String] as? Int ?? 1) == 1 else {
        return "unsupported_image_orientation"
    }

    let pixels = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    report.imagePixels = Rect(pixels)
    let scaleX = pixels.width / window.width
    let scaleY = pixels.height / window.height
    guard scaleX.isFinite, scaleY.isFinite,
          abs(scaleX - scaleY) * min(window.width, window.height) <= 2 else {
        return "window_image_aspect_mismatch"
    }
    let composerPixels = CGRect(x: (composer.minX - window.minX) * scaleX,
                                y: (composer.minY - window.minY) * scaleY,
                                width: composer.width * scaleX, height: composer.height * scaleY)
    let composerBounds = normalized(composerPixels, in: pixels)
    report.composerNormalizedImageRect = Rect(composerBounds)
    let crop = CGRect(x: ceil(composerPixels.minX), y: ceil(composerPixels.minY),
                      width: floor(composerPixels.maxX) - ceil(composerPixels.minX),
                      height: floor(composerPixels.maxY) - ceil(composerPixels.minY))
    guard crop.size.width >= 1, crop.size.height >= 1, pixels.contains(crop) else {
        return "invalid_composer_crop"
    }

    // Scan the whole image for matches across region edges and crop each side for local OCR.
    let regions: [(String, CGRect)] = [
        ("composer", crop),
        ("window", pixels),
        ("above", CGRect(x: 0, y: 0, width: pixels.width, height: crop.minY)),
        ("below", CGRect(x: 0, y: crop.maxY, width: pixels.width, height: pixels.height - crop.maxY)),
        ("left", CGRect(x: 0, y: crop.minY, width: crop.minX, height: crop.height)),
        ("right", CGRect(x: crop.maxX, y: crop.minY, width: pixels.width - crop.maxX, height: crop.height)),
    ]
    var composerMatches: [CGRect] = []
    var windowMatches: [CGRect] = []
    do {
        for (name, region) in regions where !region.isEmpty {
            guard let scan = name == "window" ? image : image.cropping(to: region) else {
                return "image_crop_failed"
            }
            var text: [String] = []
            var boxes = try recognize(scan, region: region, imagePixels: pixels, text: &text)
            report.recognizedText[name] = text
            if name == "window" { windowMatches = boxes }
            if name == "composer" {
                // The owned fixture's 22-point editor places the short marked text
                // at the leading edge of the first line, with a 10x12 point inset.
                let fixtureLine = CGRect(x: crop.minX, y: crop.minY, width: ceil(60 * scaleX),
                                         height: ceil(65 * scaleY)).intersection(crop)
                let isDraftFixture = report.expectedWindowTitle == "OpenDesk ESP32 Draft Fixture"
                if (shortComposition && text.isEmpty) || (expected.isEmpty && isDraftFixture && text.isEmpty) {
                    let passes: [(String, CGRect, Int, Int)] = expected.isEmpty ?
                        [("composer-leading-line", fixtureLine, 1, 40)] :
                        [("composer-english-1x", crop, 1, 40), ("composer-english-3x", crop, 3, 32)] +
                        (isDraftFixture ? [("composer-leading-line", fixtureLine, 1, 40)] : [])
                    for (label, area, scale, padding) in passes {
                        guard let source = image.cropping(to: area),
                              let padded = paddedCompositionCrop(source, scale: scale, padding: padding) else {
                            return "image_crop_failed"
                        }
                        let margin = Double(padding) / Double(scale)
                        let mappedRegion = area.insetBy(dx: -margin, dy: -margin)
                        var paddedText: [String] = []
                        let found = try recognize(padded, region: mappedRegion, imagePixels: pixels,
                                                  text: &paddedText, compositionCrop: true)
                        report.recognizedText[label] = paddedText
                        boxes = found.filter { normalized(area, in: pixels).contains($0) }
                        if expected.isEmpty && !boxes.isEmpty { return "text_in_empty_composer" }
                        if paddedText == [report.expectedText] && boxes.count == 1 {
                            report.composerRecognitionPass = label
                            break
                        }
                        boxes = []
                    }
                } else {
                    report.composerRecognitionPass = "composer"
                }
                if shortComposition && !text.isEmpty && text != [report.expectedText] {
                    return "unexpected_short_composition_ocr"
                }
                composerMatches = boxes
            }
            if expected.isEmpty { continue }
            for box in boxes {
                // A window-wide OCR box may overhang glyphs that the exact crop also recognized.
                let corroborated = name == "window" && !composerBounds.contains(box) &&
                    composerMatches.contains { sameLocation($0, box) }
                let insideComposer = name == "composer" || (name == "window" && composerBounds.contains(box))
                report.witnesses.append(Witness(text: report.expectedText, source: name,
                                                normalizedImageRect: Rect(box),
                                                insideComposer: insideComposer || corroborated,
                                                corroboratedByComposerCrop: corroborated ? true : nil))
            }
        }
    } catch {
        return "ocr_failed"
    }
    if let title = report.expectedWindowTitle,
       !(report.recognizedText["above"] ?? []).contains(where: {
           $0.trimmingCharacters(in: CharacterSet(charactersIn: "•●○ ")) == title
       }) { return "window_title_not_found" }
    if expected.isEmpty {
        let hasWindowText = windowMatches.contains { composerBounds.contains(CGPoint(x: $0.midX, y: $0.midY)) }
        return report.recognizedText["composer"] == [] && !hasWindowText ? nil : "text_in_empty_composer"
    }
    if report.witnesses.contains(where: { !$0.insideComposer }) { return "draft_outside_composer" }
    if composerMatches.isEmpty { return "draft_not_found_in_composer" }
    if shortComposition {
        let corroborated = windowMatches.count == 1 && composerMatches.count == 1 &&
                           composerMatches[0].intersects(windowMatches[0])
        report.windowCorroboratedShortComposition = corroborated
        // Whole-window OCR may omit a lone marked glyph. In that case require
        // the fixture's verified title and the measured leading-line witness.
        let localized = windowMatches.isEmpty && report.composerRecognitionPass == "composer-leading-line"
        if !corroborated && !localized { return "short_composition_not_corroborated" }
    }
    return nil
}

var report = Report()
report.error = verify(arguments, report: &report)
report.ok = report.error == nil
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
if let data = try? encoder.encode(report) {
    print(String(decoding: data, as: UTF8.self))
} else {
    print(#"{"ok":false,"error":"report_encoding_failed"}"#)
    exit(1)
}
exit(report.ok ? 0 : 1)
