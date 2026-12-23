// Exercise the shipping HTML without a window, installed client, or data store.
import AppKit
import WebKit

final class Sink: NSObject, WKScriptMessageHandler {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {}
}

func fail(_ reason: String) -> Never {
  fputs(reason + "\n", stderr)
  exit(1)
}

_ = NSApplication.shared.setActivationPolicy(.prohibited)
guard NSApp.activationPolicy() == .prohibited else { fail("Unexpected activation policy") }
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
for name in ["host", "chrome", "cove"] {
  config.userContentController.add(Sink(), name: name)
}
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 786, height: 908), configuration: config)
func until(_ done: () -> Bool) {
  let deadline = Date().addingTimeInterval(10)
  while !done() {
    if Date() >= deadline { fail("WebKit timed out at \(web.frame.size)") }
    RunLoop.main.run(until: Date().addingTimeInterval(0.01))
  }
  if web.window != nil || NSApp.activationPolicy() != .prohibited { fail("Expected a detached view") }
}

@discardableResult
func js(_ script: String) -> Any? {
  var done = false
  var value: Any?
  web.evaluateJavaScript(script) { result, error in
    if let error { fail("JavaScript failed: \(error)") }
    value = result
    done = true
  }
  until { done }
  return value
}

func check(_ width: Int, _ height: Int) {
  web.setFrameSize(NSSize(width: width, height: height))
  until {
    js("Number(app.dataset.renderedWidth) === \(width) && $('#shell').clientHeight === \(height)") as? Bool == true
  }
  let error = js("checkChat()") as? String
  if error != "" { fail("\(width) × \(height): \(error ?? "No result")") }
  // Nonempty DOM alone doesn't prove the scroller painted. Sample the
  // middle of the dark transcript, outside both rails and the job dock.
  let options = WKSnapshotConfiguration()
  options.rect = NSRect(x: width / 4, y: 80, width: width / 2, height: height - 300)
  options.afterScreenUpdates = false
  var done = false
  web.takeSnapshot(with: options) { image, error in
    guard let raster = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
      fail("Missing WebKit snapshot: \(String(describing: error))")
    }
    var pixels = [UInt8](repeating: 0, count: 320 * 160)
    pixels.withUnsafeMutableBytes { bytes in
      let context = CGContext(data: bytes.baseAddress, width: 320, height: 160, bitsPerComponent: 8,
                              bytesPerRow: 320, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
      context.draw(raster, in: CGRect(x: 0, y: 0, width: 320, height: 160))
    }
    let ink = pixels.filter { $0 > 64 }.count
    if ink < 100 || ink > pixels.count / 2 { fail("Empty frame at \(width) × \(height)") }
    done = true
  }
  until { done }
}

let source = CommandLine.arguments.dropFirst().first ?? "out/native.html"
web.loadHTMLString(try String(contentsOfFile: source, encoding: .utf8), baseURL: URL(string: "https://cove.invalid/"))
until { !web.isLoading }
js(try String(contentsOfFile: "test/mac_chat_resize.js", encoding: .utf8))
check(786, 908)
check(1590, 908)
check(786, 908)
check(786, 600)
check(1890, 908)
js("readTable()")
for (width, height) in [(350, 606), (1590, 908), (700, 660), (560, 740), (800, 900), (1500, 912)] {
  check(width, height)
}
js("readParagraph()")
check(350, 620)
check(1590, 908)
print("PASS WebKit chat resize, live tail, table, paragraph, background commands and rendered pixels")
