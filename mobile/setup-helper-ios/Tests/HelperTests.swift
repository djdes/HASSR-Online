import XCTest
@testable import SetupHelper

final class HelperTests: XCTestCase {
    func testSharedTemplatesAndRequiredFields() async throws {
        try await MainActor.run {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: directory) }
            let store = HelperStore(directory: directory)
            XCTAssertNil(store.error); XCTAssertEqual(store.builtins.count, 12)
            for template in store.builtins { try template.validate() }
            let product = try XCTUnwrap(store.templates.first { $0.id == "product" })
            var values = LabelValues.initial(product, profile: LabelProfile())
            XCTAssertThrowsError(try values.validate(product))
            values.texts["product"] = "Салат Цезарь"
            try values.validate(product)
            values.texts["product"] = String(repeating: "я", count: 61)
            XCTAssertThrowsError(try values.validate(product))
        }
    }

    func testDurationArithmeticAndUnknownVariables() {
        let now = Date(timeIntervalSince1970: 0)
        var values = LabelValues(); values.dates["madeAt"] = now; values.durations["life"] = 1440
        XCTAssertEqual(values.resolve("{{madeAt+life|datetime}}", timeZone: TimeZone(secondsFromGMT: 0)!), "02.01.1970 00:00")
        XCTAssertEqual(values.resolve("{{missing}} {{madeAt+missing}}"), " ")
        XCTAssertEqual(LabelValues.minutes("7d"), 10080)
        XCTAssertNil(LabelValues.minutes("-1h")); XCTAssertNil(LabelValues.minutes("0h")); XCTAssertNil(LabelValues.minutes("999999d"))
    }

    func testBitmapPolarityPaddingAndTsplCopies() throws {
        let bitmap = try MonoBitmap(width: 9, height: 1, grayscale: [0, 255, 255, 255, 255, 255, 255, 255, 0])
        XCTAssertEqual(bitmap.bytes, [0x7f, 0x7f])
        let payload = bitmap.tspl(settings: PrintSettings(), copies: 200)
        XCTAssertTrue(payload.starts(with: Data("SIZE 58 mm,40 mm\r\nGAP 2.0 mm,0 mm\r\n".utf8)))
        XCTAssertTrue(payload.suffix(12) == Data("PRINT 99,1\r\n".utf8))
        XCTAssertThrowsError(try MonoBitmap(width: 0, height: 1, grayscale: []))
    }

    func testFlowControlCannotStartConcurrentOrEmptyJobs() throws {
        var queue = WriteBuffer()
        XCTAssertThrowsError(try queue.begin(Data()))
        try queue.begin(Data([1, 2, 3, 4, 5]))
        XCTAssertEqual(queue.next(limit: 2), Data([1, 2]))
        XCTAssertThrowsError(try queue.begin(Data([9])))
        queue.advance(2); XCTAssertEqual(queue.next(limit: 180), Data([3, 4, 5]))
        queue.advance(3); XCTAssertTrue(queue.isEmpty); XCTAssertEqual(queue.progress, 1)
        queue.clear(); XCTAssertEqual(queue.progress, 0)
    }

    func testAtomicPersistenceCustomLayoutsAndHistory() async throws {
        try await MainActor.run {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: directory) }
            let store = HelperStore(directory: directory)
            var template = try XCTUnwrap(store.templates.first)
            template.id = UUID().uuidString; template.title = "Свой макет"
            store.save(template)
            store.update { $0.profile.organization = "Тестовая кухня" }
            store.record(HistoryEntry(template: template, values: LabelValues(), copies: 1))
            let reloaded = HelperStore(directory: directory)
            XCTAssertEqual(reloaded.state.profile.organization, "Тестовая кухня")
            XCTAssertEqual(reloaded.state.history.count, 1)
            XCTAssertEqual(reloaded.templates.last?.id, template.id)
            reloaded.reset(template.id)
            XCTAssertFalse(reloaded.templates.contains { $0.id == template.id })
        }
    }

    func testEveryTemplateRendersBoundedRaster() async throws {
        try await MainActor.run {
            let store = HelperStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
            for template in store.templates {
                let bitmap = try LabelRenderer.render(template, values: LabelValues.initial(template, profile: LabelProfile()), settings: PrintSettings())
                XCTAssertEqual(bitmap.width, 464); XCTAssertEqual(bitmap.height, 320)
                XCTAssertEqual(bitmap.bytes.count, 58 * 320)
                XCTAssertNotNil(bitmap.image)
                XCTAssertTrue(bitmap.bytes.contains { $0 != 255 }, template.id)
            }
        }
    }

    func testInvalidLayoutAndFailedPersistenceDoNotReplaceState() async throws {
        try await MainActor.run {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: directory) }
            try Data("not a directory".utf8).write(to: directory)
            let store = HelperStore(directory: directory)
            store.update { $0.profile.organization = "Must not be published" }
            XCTAssertNotNil(store.error)
            XCTAssertTrue(store.state.profile.organization.isEmpty)
            var template = try XCTUnwrap(store.templates.first { $0.id == "product" })
            template.fields.append(template.fields[0])
            XCTAssertThrowsError(try template.validate())
            template.fields.removeLast(); template.elements[0].step = 0
            XCTAssertThrowsError(try template.validate())
        }
    }
}
