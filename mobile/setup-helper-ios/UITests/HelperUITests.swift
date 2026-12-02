import XCTest

final class HelperUITests: XCTestCase {
    private func app(dark: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--reset", "-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU", "-AppleInterfaceStyle", dark ? "Dark" : "Light"]
        if dark { app.launchArguments.append("--dark") }
        app.launch(); return app
    }
    private func screenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
    }
    func testTemplatesComposerEditorAndSettings() {
        let app = app()
        let product = app.buttons["template-product"]
        XCTAssertTrue(product.waitForExistence(timeout: 15)); screenshot("01-templates-light")
        product.tap()
        let field = app.textFields["field-product"]
        XCTAssertTrue(field.waitForExistence(timeout: 5)); field.tap(); field.typeText("Salad")
        app.buttons["dismissKeyboard"].tap(); screenshot("02-label-light")
        app.buttons["editLayout"].tap()
        XCTAssertTrue(app.buttons["saveLayout"].waitForExistence(timeout: 5))
        screenshot("03-editor-light"); app.buttons["saveLayout"].tap()
        app.tabBars.buttons["Настройки"].tap()
        XCTAssertTrue(app.textFields["organizationField"].waitForExistence(timeout: 5))
        screenshot("04-settings-light")
    }
    func testDarkThemeStartsWithoutBluetoothPrompt() {
        let app = app(dark: true)
        XCTAssertTrue(app.buttons["template-product"].waitForExistence(timeout: 15))
        XCTAssertEqual(app.alerts.count, 0)
        screenshot("05-templates-dark")
        app.buttons["template-product"].tap(); screenshot("06-label-dark")
    }
    func testSettingsWithAccessibilityTextSize() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--reset", "--large-text", "-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU"]
        app.launch()
        XCTAssertTrue(app.buttons["template-product"].waitForExistence(timeout: 15))
        app.tabBars.buttons["Настройки"].tap()
        XCTAssertTrue(app.textFields["organizationField"].waitForExistence(timeout: 5))
        app.swipeUp()
        XCTAssertTrue(app.steppers.firstMatch.waitForExistence(timeout: 5))
        screenshot("07-settings-large-text")
    }
}
