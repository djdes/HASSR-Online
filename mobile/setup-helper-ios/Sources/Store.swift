import Foundation
import Combine

struct HistoryEntry: Codable, Identifiable, Equatable {
    var id = UUID()
    var date = Date()
    var template: LabelTemplate
    var values: LabelValues
    var copies: Int
}

struct SavedState: Codable {
    var profile = LabelProfile()
    var settings = PrintSettings()
    var layouts: [LabelTemplate] = []
    var history: [HistoryEntry] = []
}

@MainActor final class HelperStore: ObservableObject {
    @Published var state = SavedState()
    @Published var error: String?
    let builtins: [LabelTemplate]
    private let file: URL

    init(directory: URL? = nil, bundle: Bundle = .main) {
        let support = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("SetupHelper", isDirectory: true)
        file = support.appendingPathComponent("state.json")
        var templates: [LabelTemplate] = []
        var loadError: String?
        do {
            let folder = bundle.resourceURL!.appendingPathComponent("Templates", isDirectory: true)
            for url in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter({ $0.pathExtension == "json" }).sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                let template = try JSONDecoder().decode(LabelTemplate.self, from: Data(contentsOf: url))
                try template.validate(); templates.append(template)
            }
            guard templates.count == 12 else { throw HelperError.invalidTemplate }
        } catch { loadError = error.localizedDescription }
        builtins = templates
        self.error = loadError
        if FileManager.default.fileExists(atPath: file.path) {
            do {
                let saved = try JSONDecoder().decode(SavedState.self, from: Data(contentsOf: file))
                for template in saved.layouts { try template.validate() }
                state = saved
            } catch { self.error = L("storageReadError") }
        }
    }

    var templates: [LabelTemplate] {
        builtins.map { original in state.layouts.first { $0.id == original.id } ?? original }
        + state.layouts.filter { custom in !builtins.contains { $0.id == custom.id } }
    }

    /// Persist before publishing. Failed writes never silently discard the previous on-disk state.
    func update(_ change: (inout SavedState) throws -> Void) {
        do {
            var next = state
            try change(&next)
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(next).write(to: file, options: [.atomic, .completeFileProtectionUnlessOpen])
            state = next
        } catch { self.error = error.localizedDescription }
    }

    func save(_ layout: LabelTemplate) {
        update { s in
            try layout.validate()
            s.layouts.removeAll { $0.id == layout.id }; s.layouts.append(layout)
        }
    }

    func reset(_ id: String) { update { $0.layouts.removeAll { $0.id == id } } }
    func record(_ entry: HistoryEntry) { update { $0.history.insert(entry, at: 0); $0.history = Array($0.history.prefix(200)) } }
}
