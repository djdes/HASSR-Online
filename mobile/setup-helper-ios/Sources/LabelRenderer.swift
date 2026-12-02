import UIKit

struct MonoBitmap: Equatable {
    let width: Int
    let height: Int
    var bytes: [UInt8]
    var stride: Int { (width + 7) / 8 }

    init(width: Int, height: Int, grayscale: [UInt8]) throws {
        guard width > 0, height > 0, width <= 576, height <= 1600, grayscale.count == width * height else { throw HelperError.invalidBitmap }
        self.width = width; self.height = height
        bytes = [UInt8](repeating: 255, count: ((width + 7) / 8) * height)
        for y in 0..<height { for x in 0..<width where grayscale[y * width + x] < 160 {
            bytes[y * ((width + 7) / 8) + x / 8] &= ~(0x80 >> (x % 8))
        }}
    }

    var image: UIImage? {
        var pixels = [UInt8](repeating: 255, count: width * height)
        for y in 0..<height { for x in 0..<width {
            pixels[y * width + x] = (bytes[y * stride + x / 8] & (0x80 >> (x % 8))) == 0 ? 0 : 255
        }}
        guard let provider = CGDataProvider(data: Data(pixels) as CFData),
              let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: width,
                                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: [], provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else { return nil }
        return UIImage(cgImage: image)
    }

    func tspl(settings: PrintSettings, copies: Int) -> Data {
        let s = settings.normalized
        let gap = String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), s.gap)
        let header = "SIZE \(s.width) mm,\(s.height) mm\r\nGAP \(gap) mm,0 mm\r\nDIRECTION \(s.rotate ? 0 : 1)\r\nREFERENCE 0,0\r\nDENSITY \(s.density)\r\nSPEED \(s.speed)\r\nCLS\r\nBITMAP 0,0,\(stride),\(height),0,"
        var data = Data(header.utf8); data.append(contentsOf: bytes)
        data.append(Data("\r\nPRINT \(min(99, max(1, copies))),1\r\n".utf8))
        return data
    }
}

enum LabelRenderer {
    /// The displayed preview is reconstructed from the exact 1-bit payload, not a second rendering.
    static func render(_ template: LabelTemplate, values: LabelValues, settings: PrintSettings) throws -> MonoBitmap {
        try template.validate()
        let s = settings.normalized
        let width = s.width * 8, height = s.height * 8
        let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
        let image = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { renderer in
            UIColor.white.setFill(); renderer.fill(CGRect(x: 0, y: 0, width: width, height: height))
            let context = renderer.cgContext
            context.setAllowsAntialiasing(false)
            let scale = min(Double(s.width) / template.size.width, Double(s.height) / template.size.height)
            let ox = (Double(s.width) - template.size.width * scale) / 2 + s.shiftX
            let oy = (Double(s.height) - template.size.height * scale) / 2 + s.shiftY
            for element in template.elements {
                func px(_ mm: Double?) -> CGFloat { CGFloat((mm ?? 0) * scale * 8) }
                let box = CGRect(x: CGFloat(ox * 8) + px(element.x), y: CGFloat(oy * 8) + px(element.y), width: px(element.w), height: px(element.h))
                context.setStrokeColor(UIColor.black.cgColor); context.setFillColor(UIColor.black.cgColor)
                context.setLineWidth(max(1, px(element.thickness ?? 0.3)))
                switch element.type {
                case "text", "image":
                    let text = values.resolve(element.type == "image" ? element.fallbackText ?? "" : element.text ?? "")
                    drawText(text, element: element, box: box, fontSize: max(1, px(element.size ?? 3)), context: context)
                case "line":
                    context.move(to: box.origin)
                    context.addLine(to: CGPoint(x: CGFloat(ox * 8) + px(element.x2), y: CGFloat(oy * 8) + px(element.y2)))
                    context.strokePath()
                case "rect", "frame":
                    var rect = box
                    if element.type == "frame" {
                        let inset = (element.inset ?? 0.8) * 8
                        rect = CGRect(x: inset + s.shiftX * 8, y: inset + s.shiftY * 8,
                                      width: Double(width) - inset * 2, height: Double(height) - inset * 2)
                    }
                    let path = UIBezierPath(roundedRect: rect, cornerRadius: px(element.radius ?? 0))
                    if element.fill == true { path.fill() } else { path.lineWidth = max(1, px(element.thickness ?? 0.3)); path.stroke() }
                case "ticks":
                    let step = max(1, element.step ?? 5)
                    let inset = (element.inset ?? 0.8) * 8
                    let length = (element.length ?? 1.2) * 8
                    for x in stride(from: step * 8, to: Double(width), by: step * 8) {
                        context.move(to: CGPoint(x: x, y: inset)); context.addLine(to: CGPoint(x: x, y: inset + length))
                        context.move(to: CGPoint(x: x, y: Double(height) - inset)); context.addLine(to: CGPoint(x: x, y: Double(height) - inset - length))
                    }
                    for y in stride(from: step * 8, to: Double(height), by: step * 8) {
                        context.move(to: CGPoint(x: inset, y: y)); context.addLine(to: CGPoint(x: inset + length, y: y))
                        context.move(to: CGPoint(x: Double(width) - inset, y: y)); context.addLine(to: CGPoint(x: Double(width) - inset - length, y: y))
                    }
                    context.strokePath()
                default: break
                }
            }
        }
        guard let cg = image.cgImage else { throw HelperError.invalidBitmap }
        var grayscale = [UInt8](repeating: 255, count: width * height)
        let rendered = grayscale.withUnsafeMutableBytes { pixels -> Bool in
            guard let c = CGContext(data: pixels.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                    bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            c.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height)); return true
        }
        guard rendered else { throw HelperError.invalidBitmap }
        return try MonoBitmap(width: width, height: height, grayscale: grayscale)
    }

    private static func drawText(_ text: String, element: LabelElement, box: CGRect, fontSize: CGFloat, context: CGContext) {
        guard box.width > 0, box.height > 0 else { return }
        context.saveGState(); defer { context.restoreGState() }
        context.clip(to: box)
        if element.invert == true { UIColor.black.setFill(); context.fill(box) }
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = element.align == "center" ? .center : element.align == "right" ? .right : .left
        paragraph.lineBreakMode = .byWordWrapping
        let limit = max(1, element.maxLines ?? 20)
        var size = fontSize
        var attributes: [NSAttributedString.Key: Any] = [:]
        var measured = CGRect.zero
        repeat {
            attributes = [.font: UIFont.systemFont(ofSize: size, weight: element.bold == true ? .bold : .regular),
                          .foregroundColor: element.invert == true ? UIColor.white : UIColor.black, .paragraphStyle: paragraph]
            measured = (text as NSString).boundingRect(with: CGSize(width: max(1, box.width - 2), height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attributes, context: nil)
            if element.fit == false || (measured.height <= box.height && measured.height <= CGFloat(limit) * size * 1.2) { break }
            size *= 0.92
        } while size > fontSize * max(0.2, element.minScale ?? 0.5)
        var draw = box.insetBy(dx: 1, dy: 0)
        let height = min(box.height, measured.height, CGFloat(limit) * size * 1.2)
        if element.valign == "center" { draw.origin.y += (box.height - height) / 2 }
        if element.valign == "bottom" { draw.origin.y += box.height - height }
        draw.size.height = height
        (text as NSString).draw(with: draw, options: [.usesLineFragmentOrigin, .usesFontLeading, .truncatesLastVisibleLine], attributes: attributes, context: nil)
    }
}
