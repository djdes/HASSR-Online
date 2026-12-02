import AppKit

// Reuse the existing tag mark as vector geometry, drawn without raster upscaling.
let destination = CommandLine.arguments[1]
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024,
                          bitsPerSample: 8, samplesPerPixel: 3, hasAlpha: false,
                          isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let brand = NSColor(srgbRed: 85 / 255, green: 102 / 255, blue: 246 / 255, alpha: 1)
brand.setFill(); NSBezierPath(rect: NSRect(x: 0, y: 0, width: 1024, height: 1024)).fill()
let transform = NSAffineTransform()
transform.translateX(by: -19.6 * 1024 / 72, yBy: 1024 + 18 * 1024 / 72)
transform.scaleX(by: 1024 / 72, yBy: -1024 / 72); transform.concat()
let path = NSBezierPath()
path.move(to: NSPoint(x: 33, y: 36)); path.line(to: NSPoint(x: 67, y: 36))
path.curve(to: NSPoint(x: 70.2, y: 37.6), controlPoint1: NSPoint(x: 69, y: 36), controlPoint2: NSPoint(x: 69, y: 36))
path.line(to: NSPoint(x: 81, y: 52.4))
path.curve(to: NSPoint(x: 81, y: 55.6), controlPoint1: NSPoint(x: 82.2, y: 54), controlPoint2: NSPoint(x: 82.2, y: 54))
path.line(to: NSPoint(x: 70.2, y: 70.4))
path.curve(to: NSPoint(x: 67, y: 72), controlPoint1: NSPoint(x: 69, y: 72), controlPoint2: NSPoint(x: 69, y: 72))
path.line(to: NSPoint(x: 33, y: 72))
path.curve(to: NSPoint(x: 29, y: 68), controlPoint1: NSPoint(x: 29, y: 72), controlPoint2: NSPoint(x: 29, y: 72))
path.line(to: NSPoint(x: 29, y: 40))
path.curve(to: NSPoint(x: 33, y: 36), controlPoint1: NSPoint(x: 29, y: 36), controlPoint2: NSPoint(x: 29, y: 36)); path.close()
NSColor.white.setFill(); path.fill()
brand.setFill()
NSBezierPath(ovalIn: NSRect(x: 66.6, y: 50.6, width: 6.8, height: 6.8)).fill()
for (y, width) in [(44.0, 24.0), (52.0, 16.0), (60.0, 20.0)] { NSBezierPath(rect: NSRect(x: 35, y: y, width: width, height: 4)).fill() }
NSGraphicsContext.restoreGraphicsState()
try FileManager.default.createDirectory(atPath: destination, withIntermediateDirectories: true)
try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: destination).appendingPathComponent("AppIcon.png"))
let contents = #"{"images":[{"filename":"AppIcon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}"#
try contents.write(toFile: destination + "/Contents.json", atomically: true, encoding: .utf8)
