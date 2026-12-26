import XCTest
final class U: XCTestCase {
  func say(_ s: String) { let e = expectation(description: "x"); URLSession.shared.dataTask(with: URL(string: "http://localhost:9192/say?" + s)!) { _, _, _ in e.fulfill() }.resume(); wait(for: [e], timeout: 5) }
  func testIt() {
    XCUIDevice.shared.orientation = .landscapeLeft
    let s = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari"); s.activate(); sleep(3)
    func tap(_ x: Double, _ y: Double) { s.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap() }
    say("open"); sleep(2)
    // the way people get there: a tap on a link, then the game loads
    tap(0.5, 0.5); say("link"); sleep(16); say("loaded")
    tap(0.5, 0.5); say("tap1"); sleep(4); say("after1")
    tap(0.5, 0.5); say("tap2"); sleep(4); say("after2")
    s.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.3); sleep(3); say("after3")
  }
}
