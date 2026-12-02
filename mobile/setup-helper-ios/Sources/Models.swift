import Foundation

func L(_ key: String) -> String { NSLocalizedString(key, comment: "") }

enum HelperError: LocalizedError {
    case invalidTemplate, invalidFields, invalidBitmap, busy, disconnected, timeout, unsupportedPrinter
    var errorDescription: String? { L(String(describing: self)) }
}

struct LabelSize: Codable, Equatable {
    var width: Double = 58
    var height: Double = 40
}

struct TemplateField: Codable, Equatable, Identifiable {
    var key: String
    var label: String
    var type: String
    var required: Bool?
    var maxLength: Int?
    var hint: String?
    var source: String?
    var options: [String]?
    var defaultValue: String?
    var dateOnly: Bool?
    var multiline: Bool?
    var fillFrom: String?
    var id: String { key }
    enum CodingKeys: String, CodingKey {
        case key, label, type, required, maxLength, hint, source, options, dateOnly, multiline, fillFrom
        case defaultValue = "default"
    }
}

struct LabelElement: Codable, Equatable {
    var type: String
    var x: Double?; var y: Double?; var w: Double?; var h: Double?
    var x2: Double?; var y2: Double?
    var text: String?; var size: Double?; var bold: Bool?
    var align: String?; var valign: String?; var maxLines: Int?
    var invert: Bool?; var fit: Bool?; var minScale: Double?
    var thickness: Double?; var radius: Double?; var fill: Bool?
    var inset: Double?; var step: Double?; var length: Double?
    var src: String?; var fallbackText: String?
}

struct LabelTemplate: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var description: String
    var size: LabelSize
    var fields: [TemplateField]
    var elements: [LabelElement]
    var record: [String: String]?

    func validate() throws {
        guard !id.isEmpty, id.count <= 100, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              title.count <= 100, size.width.isFinite, size.height.isFinite,
              (25...72).contains(size.width), (10...200).contains(size.height),
              fields.count <= 30, elements.count <= 100,
              Set(fields.map(\.key)).count == fields.count else { throw HelperError.invalidTemplate }
        for field in fields {
            guard field.key.range(of: "^[a-zA-Z][a-zA-Z0-9_]{0,39}$", options: .regularExpression) != nil,
                  !field.label.isEmpty, ["text", "datetime", "duration"].contains(field.type),
                  (1...2000).contains(field.maxLength ?? 160) else { throw HelperError.invalidTemplate }
        }
        for e in elements {
            guard ["text", "line", "rect", "frame", "ticks", "image"].contains(e.type),
                  [e.x, e.y, e.w, e.h, e.x2, e.y2, e.size, e.thickness, e.radius, e.inset, e.step, e.length]
                    .compactMap({ $0 }).allSatisfy({ $0.isFinite && abs($0) <= 1000 }),
                  (e.text?.count ?? 0) <= 4000, (e.w ?? 1) > 0, (e.h ?? 1) > 0,
                  (e.size ?? 3) > 0, (e.step ?? 5) > 0 else { throw HelperError.invalidTemplate }
        }
    }
}

struct PrintSettings: Codable, Equatable {
    var width = 58; var height = 40
    var gap = 2.0; var density = 8; var speed = 3
    var rotate = false; var shiftX = 0.0; var shiftY = 0.0
    var normalized: PrintSettings {
        var s = self
        s.width = min(72, max(25, width)); s.height = min(200, max(10, height))
        s.gap = gap.isFinite ? min(10, max(0, gap)) : 2
        s.density = min(15, max(0, density)); s.speed = min(4, max(2, speed))
        s.shiftX = shiftX.isFinite ? min(5, max(-5, shiftX)) : 0
        s.shiftY = shiftY.isFinite ? min(5, max(-5, shiftY)) : 0
        return s
    }
}

struct LabelProfile: Codable, Equatable {
    var organization = ""; var website = ""; var employee = ""
}

struct LabelValues: Codable, Equatable {
    var texts: [String: String] = [:]
    var dates: [String: Date] = [:]
    var durations: [String: Int] = [:]

    static func minutes(_ text: String) -> Int? {
        guard let match = text.range(of: "^[0-9]{1,6}[mhd]$", options: .regularExpression), match == text.startIndex..<text.endIndex,
              let number = Int(text.dropLast()), number > 0 else { return nil }
        let multiplier = text.last == "d" ? 1440 : text.last == "h" ? 60 : 1
        let value = number * multiplier
        return value <= 5_256_000 ? value : nil
    }

    static func initial(_ template: LabelTemplate, profile: LabelProfile, now: Date = Date()) -> LabelValues {
        var result = LabelValues()
        result.dates["now"] = now
        result.texts = ["org.name": profile.organization, "org.site": profile.website, "user.name": profile.employee,
                        "label.size": "\(Int(template.size.width))×\(Int(template.size.height))", "app.version": "1.0.0"]
        for field in template.fields {
            let value = field.defaultValue ?? ""
            switch field.type {
            case "datetime":
                var date = now
                if value.hasPrefix("now+") || value.hasPrefix("now-"), let offset = minutes(String(value.dropFirst(4))) {
                    date = now.addingTimeInterval(Double(offset * 60) * (value.hasPrefix("now-") ? -1 : 1))
                }
                result.dates[field.key] = date
            case "duration": result.durations[field.key] = minutes(value) ?? 1440
            default: result.texts[field.key] = result.resolve(value)
            }
        }
        return result
    }

    func resolve(_ pattern: String, timeZone: TimeZone = .current) -> String {
        guard let regex = try? NSRegularExpression(pattern: #"\{\{\s*([A-Za-z0-9_.]+)(?:\s*\+\s*([A-Za-z0-9_.]+))?\s*(?:\|\s*([a-z]+)\s*)?\}\}"#) else { return pattern }
        var result = pattern
        for match in regex.matches(in: pattern, range: NSRange(pattern.startIndex..., in: pattern)).reversed() {
            func group(_ index: Int) -> String? { Range(match.range(at: index), in: pattern).map { String(pattern[$0]) } }
            let key = group(1) ?? "", plus = group(2), filter = group(3)
            var value = ""
            if var date = dates[key] {
                if let plus {
                    guard let minutes = durations[plus] else {
                        if let range = Range(match.range, in: result) { result.replaceSubrange(range, with: "") }
                        continue
                    }
                    date.addTimeInterval(Double(minutes) * 60)
                }
                let formatter = DateFormatter()
                formatter.locale = Locale(identifier: "ru_RU"); formatter.timeZone = timeZone
                formatter.dateFormat = filter == "date" ? "dd.MM.yyyy" : filter == "time" ? "HH:mm" : "dd.MM.yyyy HH:mm"
                value = formatter.string(from: date)
            } else if plus == nil {
                if let minutes = durations[key] {
                    value = minutes % 1440 == 0 ? "\(minutes / 1440) \(L("daysShort"))" : minutes % 60 == 0 ? "\(minutes / 60) \(L("hoursShort"))" : "\(minutes) \(L("minutesShort"))"
                } else { value = texts[key] ?? "" }
                if filter == "upper" { value = value.uppercased() }
            }
            if let range = Range(match.range, in: result) { result.replaceSubrange(range, with: value) }
        }
        return result
    }

    func validate(_ template: LabelTemplate) throws {
        for f in template.fields {
            switch f.type {
            case "datetime": guard dates[f.key] != nil else { throw HelperError.invalidFields }
            case "duration": guard let n = durations[f.key], (1...5_256_000).contains(n) else { throw HelperError.invalidFields }
            default:
                let value = texts[f.key] ?? ""
                guard !(f.required == true && value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty), value.count <= (f.maxLength ?? 160) else { throw HelperError.invalidFields }
            }
        }
    }
}
