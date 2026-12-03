import CoreGraphics
import Foundation

@main
struct DrawingOffline {
    static func main() throws {
        let display = CGRect(x: -1080, y: -300, width: 1080, height: 1200)
        let screen = CGRect(x: -1080, y: 50, width: 1080, height: 1200)
        let crop = CGRect(x: -950, y: -250, width: 560, height: 400)
        let fullFrame = try drawingFrame(display: display, screen: screen, crop: nil)
        let cropFrame = try drawingFrame(display: display, screen: screen, crop: crop)
        precondition(fullFrame == screen)
        precondition(cropFrame == CGRect(x: -950, y: 800, width: 560, height: 400))
        do {
            _ = try drawingFrame(display: display, screen: screen, crop: crop.offsetBy(dx: -300, dy: 0))
            preconditionFailure("Crop outside the selected display was accepted")
        } catch let error as BridgeError { precondition(error.description == "DRAWING_DISPLAY_UNAVAILABLE") }

        let json = """
        [
          {"kind":"pen","color":"#ff626b","width":4,"points":[[0,2000],[2600,2000],[2600,3100]]},
          {"kind":"pen","color":"#ffffff","width":8,"points":[[8500,8500]]},
          {"kind":"arrow","color":"#ffd166","width":4,"points":[[4500,2000],[8000,2000]]},
          {"kind":"rectangle","color":"#66e5aa","width":4,"points":[[5500,6500],[3800,4200]]},
          {"kind":"text","color":"#78b7ff","width":2,"points":[[800,6600]],"text":"中文"}
        ]
        """
        let marks = try JSONDecoder().decode([DrawingMark].self, from: Data(json.utf8))
        precondition(marks.allSatisfy(\.isValid))
        for invalid in [json.replacingOccurrences(of: "#ff626b", with: "#000000"),
                        json.replacingOccurrences(of: "[800,6600]", with: "[800,6600,3]"),
                        json.replacingOccurrences(of: "[8000,2000]", with: "[4500,2000]"),
                        json.replacingOccurrences(of: "中文", with: String(repeating: "界", count: 41))] {
            let decoded = try JSONDecoder().decode([DrawingMark].self, from: Data(invalid.utf8))
            precondition(decoded.contains { !$0.isValid })
        }
        for scale in [1, 2] { checkPixels(marks, scale: scale) }
        print("PASS drawing frame mapping, bounded validation and authored glyph/stroke pixels at 1x and 2x")
    }

    private static func checkPixels(_ marks: [DrawingMark], scale: Int) {
        let w = 200 * scale, h = 120 * scale
        var pixels = [UInt8](repeating: 0, count: w * h * 4)
        pixels.withUnsafeMutableBytes { buffer in
            guard let ctx = CGContext(data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8,
                bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
            else { preconditionFailure("No bitmap context") }
            ctx.translateBy(x: 0, y: CGFloat(h))
            ctx.scaleBy(x: CGFloat(scale), y: -CGFloat(scale))
            for mark in marks { mark.draw(in: ctx, size: CGSize(width: 200, height: 120)) }
            func alpha(_ x: Int, _ y: Int) -> UInt8 { buffer[(y * scale * w + x * scale) * 4 + 3] }
            precondition(alpha(2, 24) > 160, "Clipped freehand stroke missing")
            precondition(alpha(52, 34) > 160, "Freehand segment missing")
            precondition(alpha(170, 102) > 160, "Pen dot missing")
            precondition(alpha(140, 24) > 160, "Arrow shaft missing")
            precondition(alpha(148, 17) > 120 && alpha(148, 31) > 120, "Arrowhead missing")
            precondition(alpha(76, 58) > 160 && alpha(97, 60) == 0, "Rectangle outline or transparent interior missing")
            let textPixels = (79..<105).reduce(0) { total, y in total + (16..<60).filter { alpha($0, y) > 160 }.count }
            precondition(textPixels > 70, "CJK text missing")
            precondition(alpha(195, 112) == 0 && alpha(4, 4) == 0, "Background was painted")
        }
    }
}
