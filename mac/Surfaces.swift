// ScreenCaptureKit and NSWorkspace stay inside the signed surface process.
// Only its parent Rust host owns the two anonymous pipe handles.
import AppKit
import CryptoKit
import ScreenCaptureKit

#if RIFF_SERVER
  @main struct RiffServerSurface {
    static func main() {
      guard CommandLine.arguments.dropFirst() == ["--surface-service"] else { exit(64) }
      Surfaces.serve()
    }
  }
#endif

private typealias Info = [String: Any]
private enum ShareFailure: Error { case invalid, permission, closed, oversized }

// Sharing uses the identity of this same process for preflight, the system
// prompt and capture. A diagnostic check must never show a dialog or a frame.
@MainActor final class ScreenAccess {
  private var waiting = false
  private var asked = false
  private var opened: TimeInterval?
  private let preflight: () -> Bool
  private let request: (@escaping @MainActor () -> Void) -> Void
  private let settings: () -> Bool

  init(
    preflight: @escaping () -> Bool = CGPreflightScreenCaptureAccess,
    request: @escaping (@escaping @MainActor () -> Void) -> Void = { done in
      // The reply pipe and existing simulator viewers cannot wait for consent.
      DispatchQueue.global(qos: .userInitiated).async {
        _ = CGRequestScreenCaptureAccess()
        DispatchQueue.main.async { done() }
      }
    },
    settings: @escaping () -> Bool = {
      guard let url = URL(
        string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
      ) else { return false }
      return NSWorkspace.shared.open(url)
    }
  ) {
    self.preflight = preflight
    self.request = request
    self.settings = settings
  }

  func status(ask: Bool = false) -> String {
    if preflight() {
      asked = false
      opened = nil
      return "granted"
    }
    if waiting { return "requesting" }
    if !ask { return asked ? "needsSettings" : "notGranted" }
    if asked {
      // macOS may not repeat a denied prompt. Only a separate, explicit
      // action may open settings. Coalesce double clicks across all clients.
      let now = ProcessInfo.processInfo.systemUptime
      if let opened, now - opened < 10 { return "settingsOpened" }
      guard settings() else { return "needsSettings" }
      opened = now
      return "settingsOpened"
    }
    waiting = true
    asked = true
    request { [weak self] in self?.waiting = false }
    return "requesting"
  }
}

final class Surfaces {
  @MainActor private lazy var access = ScreenAccess()
  static func serve() -> Never {
    NSApplication.shared.setActivationPolicy(.prohibited)
    let service = Surfaces()
    DispatchQueue.global(qos: .userInitiated).async {
      let input = FileHandle.standardOutput
      while let line = readLine() {
        guard line.utf8.count < 8192,
          let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? Info
        else { break }
        let done = DispatchSemaphore(value: 0)
        Task { @MainActor in
          defer { done.signal() }
          let reply: Info
          do { reply = try await service.process(object) } catch ShareFailure.permission {
            reply = ["error": "capture permission"]
          } catch { reply = ["error": "source unavailable"] }
          if var data = try? JSONSerialization.data(
            withJSONObject: reply, options: [.withoutEscapingSlashes, .sortedKeys])
          {
            data.append(10)
            try? input.write(contentsOf: data)
          }
        }
        done.wait()
      }
      exit(0)
    }
    NSApplication.shared.run()
    exit(0)
  }
  private var apps = [String: URL]()
  private var resources = [String: String]()
  private var lastScan = Date.distantPast
  private var content: SCShareableContent?
  private var lastContent = Date.distantPast
  private let fm = FileManager.default
  private func identifier(_ url: URL) -> String {
    let hash = SHA256.hash(data: Data(url.standardizedFileURL.path.utf8))
    return "a" + hash.prefix(12).map { String(format: "%02x", $0) }.joined()
  }
  private func register(_ url: URL) {
    guard url.pathExtension.lowercased() == "app", url.isFileURL,
      url.standardizedFileURL != Bundle.main.bundleURL.standardizedFileURL,
      let bundle = Bundle(url: url), bundle.bundleIdentifier != Bundle.main.bundleIdentifier,
      bundle.executableURL != nil
    else { return }
    apps[identifier(url)] = url.standardizedFileURL
  }
  private func installed(_ base: URL, _ depth: Int) {
    guard depth <= 3,
      let urls = try? fm.contentsOfDirectory(
        at: base, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isPackageKey],
        options: [.skipsHiddenFiles])
    else { return }
    for url in urls {
      guard
        let meta = try? url.resourceValues(forKeys: [
          .isDirectoryKey, .isSymbolicLinkKey, .isPackageKey,
        ]), meta.isDirectory == true, meta.isSymbolicLink != true
      else { continue }
      if url.pathExtension.lowercased() == "app" {
        register(url)
      } else if meta.isPackage != true {
        installed(url, depth + 1)
      }
    }
  }
  private func icon(_ url: URL, _ id: String) -> String? {
    if let result = resources[id] { return result }
    let image = NSWorkspace.shared.icon(forFile: url.path)
    let edge = 48
    guard
      let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: edge, pixelsHigh: edge, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0),
      let graphics = NSGraphicsContext(bitmapImageRep: bitmap)
    else { return nil }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = graphics
    image.draw(in: NSRect(x: 0, y: 0, width: edge, height: edge))
    graphics.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    guard let png = bitmap.representation(using: .png, properties: [:]), png.count < 13000 else {
      return nil
    }
    let encoded = png.base64EncodedString()
    resources[id] = encoded
    return encoded
  }
  private func shareable(force: Bool = false) async throws -> SCShareableContent {
    guard CGPreflightScreenCaptureAccess() else { throw ShareFailure.permission }
    if !force, let content, Date().timeIntervalSince(lastContent) < 0.8 { return content }
    let fresh = try await SCShareableContent.excludingDesktopWindows(
      true, onScreenWindowsOnly: false)
    content = fresh
    lastContent = Date()
    return fresh
  }
  private func windowID(_ w: SCWindow) -> String {
    "w\(w.windowID)-\(w.owningApplication?.processID ?? -1)"
  }
  private func suitable(_ w: SCWindow) -> Bool {
    w.windowLayer == 0 && w.frame.width > 80 && w.frame.height > 55 && w.owningApplication != nil
      && w.owningApplication?.bundleIdentifier != Bundle.main.bundleIdentifier
  }
  private func windows(_ sc: SCShareableContent?, _ running: [NSRunningApplication]) -> [SCWindow] {
    let ids = Set(running.map(\.processIdentifier))
    return sc?.windows.filter { suitable($0) && ids.contains($0.owningApplication!.processID) }
      .sorted { a, b in a.isOnScreen != b.isOnScreen ? a.isOnScreen : a.windowID < b.windowID }
      ?? []
  }
  private func name(_ url: URL) -> String {
    let title = fm.displayName(atPath: url.path)
    return String((title.hasSuffix(".app") ? String(title.dropLast(4)) : title).prefix(80))
  }
  private func liveApps() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter {
      $0.activationPolicy == .regular && !$0.isTerminated && $0.bundleURL != nil
    }
  }
  @MainActor private func scan(_ force: Bool) async -> Info {
    if force || Date().timeIntervalSince(lastScan) > 120 {
      apps.removeAll()
      resources.removeAll()
      for base in [
        URL(fileURLWithPath: "/Applications"), URL(fileURLWithPath: "/System/Applications"),
        fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications"),
      ] {
        installed(base, 0)
      }
      lastScan = Date()
    }
    let running = liveApps()
    for app in running { if let url = app.bundleURL { register(url) } }
    let sc = try? await shareable(force: true)
    let active = Dictionary(grouping: running) { identifier($0.bundleURL!) }
    let sorted = apps.keys.sorted { first, other in
      if (active[first] != nil) != (active[other] != nil) { return active[first] != nil }
      return apps[first]!.lastPathComponent.localizedStandardCompare(apps[other]!.lastPathComponent)
        == .orderedAscending
    }
    var budget = 430000
    let rows: [Info] = sorted.prefix(1100).compactMap { id in
      guard let url = apps[id], fm.fileExists(atPath: url.path) else { return nil }
      let instances = active[id] ?? []
      let list = windows(sc, instances)
      let titles: [Info] = list.prefix(32).enumerated().map { i, w in
        let t = w.title ?? ""
        return [
          "id": windowID(w),
          "name": t.isEmpty ? riffText("Окно \(i+1)", "Window \(i+1)") : String(t.prefix(130)),
        ]
      }
      var row: Info = [
        "id": id, "name": instances.first?.localizedName ?? name(url),
        "running": !instances.isEmpty, "windows": titles,
      ]
      if instances.contains(where: { $0.bundleIdentifier == "com.apple.iphonesimulator" }) {
        row["simulator"] = "ios"
      }
      if budget > 0, let data = icon(url, id) {
        budget -= data.utf8.count
        row["icon"] = data
      }
      return row
    }
    let displays: [Info] = NSScreen.screens.compactMap { display in
      guard
        let num = display.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber
      else { return nil }
      let id = num.uint32Value
      return [
        "id": "d\(id)", "name": display.localizedName,
        "detail": "\(CGDisplayPixelsWide(id)) × \(CGDisplayPixelsHigh(id))",
      ]
    }
    return [
      "apps": rows, "screens": displays, "capture": sc != nil,
      "screenAccess": access.status(),
    ]
  }
  private func select(_ id: String, _ kind: String) async throws -> Info {
    if kind == "application" {
      guard let url = apps[id], identifier(url) == id, fm.fileExists(atPath: url.path) else {
        throw ShareFailure.invalid
      }
      var instances = liveApps().filter { $0.bundleURL?.standardizedFileURL == url }
      if instances.isEmpty {
        let opts = NSWorkspace.OpenConfiguration()
        opts.addsToRecentItems = false
        opts.activates = true
        let app = try await NSWorkspace.shared.openApplication(at: url, configuration: opts)
        instances = [app]
      }
      guard CGPreflightScreenCaptureAccess() else { return ["permission": true, "launched": true] }
      for _ in 0..<8 {
        let all = try await shareable(force: true)
        let list = windows(all, instances)
        if list.count > 1 { return ["choose": true] }
        if let w = list.first { return ["id": windowID(w), "name": name(url)] }
        try await Task.sleep(nanoseconds: 155_000_000)
      }
      return ["launched": true]
    }
    let sc = try await shareable(force: true)
    if kind == "display", let display = sc.displays.first(where: { "d\($0.displayID)" == id }) {
      return ["id": "d\(display.displayID)", "name": riffText("Весь экран", "Entire Screen")]
    }
    if kind == "window", let w = sc.windows.first(where: { suitable($0) && windowID($0) == id }) {
      return [
        "id": windowID(w),
        "name": String(
          (w.title ?? w.owningApplication?.applicationName ?? riffText("Окно", "Window")).prefix(
            130)),
      ]
    }
    throw ShareFailure.closed
  }
  private func frame(_ id: String, edge: Int, previous: String?) async throws -> Info {
    let sc = try await shareable()
    let filter: SCContentFilter
    if id.hasPrefix("w"), let w = sc.windows.first(where: { suitable($0) && windowID($0) == id }) {
      filter = SCContentFilter(desktopIndependentWindow: w)
    } else if id.hasPrefix("d"), let screen = sc.displays.first(where: { "d\($0.displayID)" == id })
    {
      filter = SCContentFilter(display: screen, excludingWindows: [])
    } else {
      throw ShareFailure.closed
    }
    let c = SCStreamConfiguration()
    let rect = filter.contentRect
    guard rect.width > 0 && rect.height > 0 else { throw ShareFailure.closed }
    let scale = min(
      CGFloat(filter.pointPixelScale),
      CGFloat(min(2048, max(480, edge))) / max(rect.width, rect.height))
    c.width = max(2, Int(rect.width * scale))
    c.height = max(2, Int(rect.height * scale))
    c.showsCursor = id.hasPrefix("d")
    c.capturesAudio = false
    c.ignoreShadowsSingleWindow = true
    let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: c)
    let bitmap = NSBitmapImageRep(cgImage: image)
    guard let data = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.76]),
      data.count <= 1_900_000
    else { throw ShareFailure.oversized }
    let stamp = Data(SHA256.hash(data: data).prefix(12)).base64EncodedString()
    if stamp == previous { return ["unchanged": true] }
    return [
      "stamp": stamp, "w": image.width, "h": image.height, "jpeg": data.base64EncodedString(),
    ]
  }
  @MainActor private func process(_ request: Info) async throws -> Info {
    guard let type = request["type"] as? String else { throw ShareFailure.invalid }
    if type == "access" {
      return ["screenAccess": access.status(ask: request["request"] as? Bool == true)]
    }
    if type == "scan" { return await scan(request["force"] as? Bool ?? false) }
    guard let id = request["id"] as? String else { throw ShareFailure.invalid }
    if type == "open" { return try await select(id, request["kind"] as? String ?? "") }
    if type == "frame" {
      return try await frame(
        id, edge: request["edge"] as? Int ?? 1080, previous: request["stamp"] as? String)
    }
    throw ShareFailure.invalid
  }
}
