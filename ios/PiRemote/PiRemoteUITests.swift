import XCTest

final class PiRemoteUITests: XCTestCase {
    #if targetEnvironment(simulator)
    @MainActor private func openAlpha() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["PI_REMOTE_FIXTURE_PORT"] = "8817"
        app.launch()
        let alpha = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Project Alpha")).firstMatch
        let paste = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Paste a private link instead")).firstMatch
        if paste.waitForExistence(timeout: 3) {
            paste.tap()
            let field = app.secureTextFields.firstMatch
            field.tap(); field.typeText("browser-test-token-only-123456789012345")
            app.buttons["Connect to computer"].tap()
        }
        XCTAssertTrue(alpha.waitForExistence(timeout: 10)); alpha.tap()
        let attach = app.buttons["Add attachments"]
        XCTAssertTrue(attach.waitForExistence(timeout: 5))
        return app
    }

    @MainActor func testBackTapWithKeyboardOpen() {
        let app = openAlpha()
        app.textFields["Message"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
        let back = app.buttons["Show sessions"]
        back.tap()
        XCTAssertTrue(back.waitForNonExistence(timeout: 3))
    }
    #endif

    @MainActor func testQuoteInSelectionMenu() throws {
        #if targetEnvironment(simulator)
        let app = openAlpha()
        let passage = app.staticTexts["Run the checks before deploying:"]
        XCTAssertTrue(passage.waitForExistence(timeout: 5))
        passage.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            .withOffset(CGVector(dx: 6, dy: 0)).press(forDuration: 1)
        let quote = app.descendants(matching: .any)["Quote"].firstMatch
        XCTAssertTrue(quote.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["Copy"].firstMatch.isHittable)
        quote.tap()
        XCTAssertTrue(app.buttons["Remove quote"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Run"].exists)
        #else
        throw XCTSkip("Uses the simulator's loopback fixture, not a live account")
        #endif
    }

    @MainActor func testPullInPairedConversation() throws {
        #if targetEnvironment(simulator)
        let app = openAlpha(), attach = app.buttons["Add attachments"]
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.69))
        let picker = app.buttons["Start without a project"]
        start.press(forDuration: 0.15, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -170)))
        XCTAssertFalse(picker.exists)
        start.press(forDuration: 0.15, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -295)))
        XCTAssertTrue(app.descendants(matching: .any)["Untitled session"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Usage: 32% of context used"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Send message"].exists)
        XCTAssertFalse(picker.exists)
        XCTAssertTrue(attach.exists)
        #else
        throw XCTSkip("Uses the simulator's loopback fixture, not a live account")
        #endif
    }
}
