import AppKit
import CryptoKit
import Darwin

// The renderer requests an exact build, never a URL, a filesystem path or a command.
// The native shell only stages a bundle after the Rust verifier has checked its signature.
enum AppRelease {
  enum Failure: Error { case package, disk, busy, launch }
  static let files = FileManager.default
  static let root = files.homeDirectoryForCurrentUser.appendingPathComponent(
    "Library/Application Support/Cove/Releases", isDirectory: true)
  static var host: URL { Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/riff-host") }
  static let seed: Void = {
    do {
      try files.createDirectory(
        at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      guard let initial = Bundle.main.resourceURL?.appendingPathComponent("Releases"),
        files.fileExists(atPath: initial.appendingPathComponent("Cove-arm64.apk.json").path)
      else { return }
      _ = try run(host, ["release", "import", "android-arm64", initial.path, root.path])
    } catch {}
  }()
  static func run(_ exe: URL, _ args: [String]) throws -> String {
    let child = Process()
    let output = Pipe()
    child.executableURL = exe
    child.arguments = args
    child.standardInput = FileHandle.nullDevice
    child.standardOutput = output
    child.standardError = output
    try child.run()
    let bytes = output.fileHandleForReading.readDataToEndOfFile()
    child.waitUntilExit()
    guard child.terminationStatus == 0 else { throw Failure.package }
    return String(decoding: bytes, as: UTF8.self)
  }
  static func native(_ request: String, root: URL) -> String {
    guard
      let ptr = request.withCString({ payload in
        root.path.withCString { cove_update_native(payload, $0) }
      })
    else {
      return
        "{\"error\":\(jsonString(riffText("Проверка недоступна", "Update check unavailable")))}"
    }
    defer { cove_release(ptr) }
    return String(cString: ptr)
  }
  static func info(_ app: URL) throws -> [String: Any] {
    let file = app.appendingPathComponent("Contents/Info.plist")
    guard
      let meta = try PropertyListSerialization.propertyList(
        from: Data(contentsOf: file), format: nil) as? [String: Any],
      meta["CFBundleIdentifier"] as? String == "app.cove.workspace",
      meta["CFBundleExecutable"] as? String == "Riff"
    else { throw Failure.package }
    return meta
  }
  static func team(_ app: URL) throws -> String {
    let sign = URL(fileURLWithPath: "/usr/bin/codesign")
    _ = try run(sign, ["--verify", "--strict", "--deep", app.path])
    let description = try run(sign, ["-dv", "--verbose=4", app.path])
    guard
      let value = description.split(separator: "\n").first(where: {
        $0.hasPrefix("TeamIdentifier=")
      })
    else { throw Failure.package }
    return String(value)
  }
  struct Candidate {
    let target: URL
    let incoming: URL
    let parent: URL
    func swap() throws {
      guard renamex_np(incoming.path, target.path, UInt32(RENAME_SWAP)) == 0 else {
        throw Failure.disk
      }
    }
    func clean() { try? files.removeItem(at: parent) }
  }
  static func stage(_ target: URL, storage: URL, release: [String: Any]) throws -> Candidate {
    let zip = storage.appendingPathComponent("verified/Riff-macOS.zip")
    let bytes = try Data(contentsOf: zip, options: .mappedIfSafe)
    guard release["target"] as? String == "macos-arm64",
      let hash = release["sha256"] as? String,
      hash == SHA256.hash(data: bytes).map({ String(format: "%02x", $0) }).joined(),
      let build = release["build"] as? Int,
      let version = release["version"] as? String,
      let oldBuild = try info(target)["CFBundleVersion"] as? String,
      let old = Int(oldBuild), build > old
    else { throw Failure.package }
    let base = target.deletingLastPathComponent()
    guard files.isWritableFile(atPath: base.path), !base.path.contains("/AppTranslocation/"),
      try target.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true
    else { throw Failure.disk }
    let folder = base.appendingPathComponent(".cove-update-" + UUID().uuidString, isDirectory: true)
    try files.createDirectory(
      at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    let app = folder.appendingPathComponent("Riff.app", isDirectory: true)
    let candidate = Candidate(target: target, incoming: app, parent: folder)
    do {
      // Make a private copy of the exact verified bytes used for extraction.
      let archive = folder.appendingPathComponent("release.zip")
      try bytes.write(to: archive, options: .withoutOverwriting)
      _ = try run(URL(fileURLWithPath: "/usr/bin/ditto"), ["-x", "-k", archive.path, folder.path])
      let meta = try info(app)
      guard try app.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true,
        meta["CFBundleVersion"] as? String == String(build),
        meta["CFBundleShortVersionString"] as? String == version.components(separatedBy: "-")[0],
        try team(app) == team(target)
      else { throw Failure.package }
      let executable = app.appendingPathComponent("Contents/MacOS/Riff")
      let probe = try run(executable, ["--self-test"])
      guard probe.contains("PASS WebKit to native Rust bridge") else { throw Failure.package }
      return candidate
    } catch {
      candidate.clean()
      throw error
    }
  }
  static func relaunch() throws {
    let runner = Process()
    runner.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/Riff")
    runner.arguments = ["--after-update"]
    runner.standardInput = FileHandle.nullDevice
    runner.standardOutput = FileHandle.nullDevice
    runner.standardError = FileHandle.nullDevice
    try runner.run()
  }
  static func waitForParent() -> Never {
    let original = getppid()
    for _ in 0..<240 {
      if original == 1 || getppid() != original {
        _ = try? run(URL(fileURLWithPath: "/usr/bin/open"), ["-n", Bundle.main.bundlePath])
        exit(0)
      }
      Thread.sleep(forTimeInterval: 0.1)
    }
    exit(1)
  }
  // This mode always swaps a disposable copy. It never writes to the running app.
  static func test(_ source: URL) throws {
    let scratch = files.temporaryDirectory.appendingPathComponent(
      UUID().uuidString, isDirectory: true)
    try files.createDirectory(
      at: scratch, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: scratch) }
    let old = scratch.appendingPathComponent("Previous.app", isDirectory: true)
    try files.copyItem(at: Bundle.main.bundleURL, to: old)
    let record = "Riff-macOS.zip.json"
    let archive = "Riff-macOS.zip"
    for name in [record, archive] {
      try files.copyItem(
        at: source.appendingPathComponent(name), to: scratch.appendingPathComponent(name))
    }
    let raw = native("{\"op\":\"ota_check\"}", root: scratch)
    guard let data = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
      let info = data["data"] as? [String: Any], var next = info["available"] as? [String: Any]
    else { throw Failure.package }
    next["op"] = "ota_prepare"
    let command = String(decoding: try JSONSerialization.data(withJSONObject: next), as: UTF8.self)
    let answer = native(command, root: scratch)
    guard
      let response = try JSONSerialization.jsonObject(with: Data(answer.utf8)) as? [String: Any],
      let meta = response["data"] as? [String: Any]
    else { throw Failure.package }
    let previous = try self.info(old)["CFBundleVersion"] as? String
    let c = try stage(old, storage: scratch, release: meta)
    try c.swap()
    guard let after = try self.info(old)["CFBundleVersion"] as? String,
      after != previous, try self.info(c.incoming)["CFBundleVersion"] as? String == previous
    else { throw Failure.package }
    _ = try team(old)
    try c.swap()
    guard try self.info(old)["CFBundleVersion"] as? String == previous else {
      throw Failure.package
    }
    print(
      "PASS verified signed Mac update, WebKit preflight, atomic swap \(previous ?? "") to \(after), rollback"
    )
  }
}
extension Workspace {
  @objc func selectRelease() {
    guard !smoke, NSApp.isActive, window.isKeyWindow else { return }
    let picker = NSOpenPanel()
    picker.canChooseFiles = false
    picker.canChooseDirectories = true
    picker.allowsMultipleSelection = false
    picker.message = riffText(
      "Папка с пакетом Riff и его подписью .json",
      "Choose the folder containing the Riff package and its signed .json file")
    picker.prompt = riffText("Проверить", "Verify")
    picker.beginSheetModal(for: window) { [weak self] outcome in
      guard outcome == .OK, let url = picker.url, let self else { return }
      self.bridgeQueue.async {
        _ = AppRelease.seed
        do {
          let entries = [("android-arm64", "Cove-arm64.apk"), ("macos-arm64", "Riff-macOS.zip")]
            .filter { item in
              AppRelease.files.fileExists(atPath: url.appendingPathComponent(item.1 + ".json").path)
            }
          guard !entries.isEmpty else { throw AppRelease.Failure.package }
          for entry in entries {
            _ = try AppRelease.run(AppRelease.host, ["release", "verify", entry.0, url.path])
          }
          var loaded = false
          for entry in entries {
            let value = try AppRelease.run(
              AppRelease.host, ["release", "import", entry.0, url.path, AppRelease.root.path])
            if value.hasPrefix("true") { loaded = true }
          }
          let message =
            loaded
            ? riffText(
              "Пакеты проверены и доступны для обновления", "Packages verified and ready to install"
            ) : riffText("Эти версии уже доступны", "These versions are already available")
          DispatchQueue.main.async {
            self.web.evaluateJavaScript("window.covePackagesLoaded(\(jsonString(message)))")
          }
        } catch {
          DispatchQueue.main.async {
            self.alert(
              riffText("Не удалось проверить пакет", "Couldn’t verify the package"),
              riffText(
                "В одной папке должны лежать архив или APK и его подписанный файл .json для этой сборки Riff.",
                "Put the archive or APK and its matching signed .json file in the same folder.")
            )
          }
        }
      }
    }
  }
  func releaseRequest(_ text: String, _ id: Int, _ op: String) {
    guard !smoke else {
      reply(
        id, "{\"error\":\(jsonString(riffText("Проверка недоступна", "Update check unavailable")))}"
      )
      return
    }
    let pipe = requests
    let response = replies
    let running = process
    let active = NSApp.isActive && window.isKeyWindow
    bridgeQueue.async { [weak self] in
      guard let self else { return }
      _ = AppRelease.seed
      let raw = AppRelease.native(text, root: AppRelease.root)
      guard op == "ota_prepare",
        let result = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
        let release = result["data"] as? [String: Any]
      else {
        self.reply(id, raw)
        return
      }
      var held = false
      do {
        guard active else { throw AppRelease.Failure.launch }
        let candidate = try AppRelease.stage(
          Bundle.main.bundleURL, storage: AppRelease.root, release: release)
        var remove = true
        defer { if remove { candidate.clean() } }
        if let p = running, p.isRunning {
          let ok: Bool = try self.controlQueue.sync {
            guard let pipe, let response else { throw HostReplies.Failure.closed }
            do {
              let status = try response.request("prepare_update", on: pipe)
              guard let ready = status["ready"] as? Bool else { throw HostReplies.Failure.invalid }
              return ready
            } catch {
              // The host may have reserved maintenance even if its reply was late.
              try? pipe.write(contentsOf: Data("cancel_update\n".utf8))
              throw error
            }
          }
          guard ok else { throw AppRelease.Failure.busy }
          held = true
        }
        try candidate.swap()
        do { try AppRelease.relaunch() } catch {
          do { try candidate.swap() } catch { remove = false }
          throw AppRelease.Failure.launch
        }
        self.reply(id, "{\"data\":true}")
        DispatchQueue.main.async { NSApp.terminate(nil) }
      } catch {
        if held {
          self.controlQueue.sync { try? pipe?.write(contentsOf: Data("cancel_update\n".utf8)) }
        }
        let message: String
        switch error {
        case AppRelease.Failure.disk:
          message = riffText(
            "Перенеси Riff в доступную для записи папку «Программы»",
            "Move Riff to a writable Applications folder")
        case is HostReplies.Failure:
          message = riffText(
            "Локальный сервер не ответил. Обновление отменено, попробуй ещё раз.",
            "The local server didn’t respond. The update was cancelled. Try again.")
        case AppRelease.Failure.busy:
          message = riffText(
            "Дождись завершения запросов и закрой активные терминалы",
            "Wait for requests to finish and close active terminals")
        default:
          message = riffText(
            "Не удалось проверить и установить пакет macOS",
            "Couldn’t verify and install the macOS update")
        }
        self.reply(id, "{\"error\":\(jsonString(message))}")
      }
    }
  }
}
