// Diagnostic binary only. Compile with swiftc test/mac_memory.swift -o out/mac-memory.
// The page runs with synthetic messages and no native host or user workspace.
import AppKit
import WebKit

private let source = CommandLine.arguments.dropFirst().first ?? "out/native.html"
private let fixture = try String(contentsOfFile: "test/mac_memory.js", encoding: .utf8)

func footprint(_ pid: pid_t) -> Double {
  var usage = rusage_info_v0()
  let ok = withUnsafeMutablePointer(to: &usage) {
    $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
      proc_pid_rusage(pid, RUSAGE_INFO_V0, $0)
    }
  }
  guard ok == 0 else { return -1 }
  return (Double(usage.ri_phys_footprint) / 1_048_576 * 10).rounded() / 10
}

final class Measure: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  let frame = NSRect(x: 0, y: 0, width: 1280, height: 840)
  var window: NSWindow!
  var web: WKWebView!
  var steps =
    ["start", "room", "progress", "stream", "tasks"]
    + (1...6).flatMap { ["read\($0)", "tasks\($0)"] } + ["closed", "after"]
  func applicationDidFinishLaunching(_ note: Notification) {
    let conf = WKWebViewConfiguration()
    conf.websiteDataStore = .nonPersistent()
    for handler in ["chrome", "cove", "host"] {
      conf.userContentController.add(self, name: handler)
    }
    web = WKWebView(frame: frame, configuration: conf)
    window = NSWindow(
      contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = web
    web.navigationDelegate = self
    do {
      web.loadHTMLString(
        try String(contentsOfFile: source, encoding: .utf8),
        baseURL: URL(string: "https://cove.invalid/"))
    } catch { fatalError("Missing HTML") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 90) { exit(12) }
  }
  func userContentController(
    _ channel: WKUserContentController, didReceive message: WKScriptMessage
  ) {}
  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
    run()
  }
  func run() {
    guard let label = steps.first else { exit(0) }
    steps.removeFirst()
    let wait = ProcessInfo.processInfo.environment["COVE_WAIT_FOR_RETIRE"] != nil
    // Read DOM state after the close grace period, at the same time as the footprint.
    if label == "after" {
      DispatchQueue.main.asyncAfter(deadline: .now() + (wait ? 21.4 : 3.5)) {
        self.measure(label, retire: wait)
      }
    } else {
      measure(label, retire: false)
    }
  }
  func measure(_ label: String, retire: Bool) {
    web.callAsyncJavaScript(
      fixture + "\nreturn sampleRoom(step)", arguments: ["step": label], in: nil, in: .page
    ) { result in
      guard case .success(let note) = result else {
        print(result)
        exit(5)
      }
      let delay = label == "after" ? 0 : 210
      DispatchQueue.main.asyncAfter(deadline: .now() + Double(delay) / 1000) {
        self.web.takeSnapshot(with: nil) { _, _ in
          // WKWebView's process is separate. This diagnostic never ships in the app.
          let pid = (self.web.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value ?? 0
          guard pid > 0 else { exit(6) }
          let data: [String: Any] = [
            "step": label, "window": footprint(getpid()), "web": footprint(pid),
            "info": note as? [String: Any] ?? [:],
          ]
          print(
            String(
              decoding: try! JSONSerialization.data(withJSONObject: data, options: [.sortedKeys]),
              as: UTF8.self))
          fflush(stdout)
          if retire && (note as? [String: Any])?["frame"] as? Bool != false { exit(7) }
          DispatchQueue.main.async { self.run() }
        }
      }
    }
  }
}
let app = NSApplication.shared
let probe = Measure()
app.setActivationPolicy(.prohibited)
app.delegate = probe
app.run()
