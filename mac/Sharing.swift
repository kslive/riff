import AppKit
import CoreImage.CIFilterBuiltins
import WebKit

// The top-level page receives layout metadata. The chosen URL, invitation
// and rendered QR stay in the native window, outside all web documents.
final class SharePanel {
  var folder: URL?
  var interfaces: [[String: String]] = []
  var code: String?
  var expires = Date.distantPast
  var qr: NSImageView?
  var timer: Timer?
  var reading = false
  var issuing = false
  var generation = UUID()
}

extension Workspace {
  func closeSharing() {
    sharing.generation = UUID()
    sharing.issuing = false
    sharing.reading = false
    sharing.code = nil
    sharing.expires = .distantPast
    sharing.qr?.removeFromSuperview()
    sharing.qr = nil
    sharing.timer?.invalidate()
    sharing.timer = nil
    sharing.interfaces = []
    sharing.folder = nil
  }
  func shareError(_ text: String) {
    web.evaluateJavaScript("window.coveShareError(\(jsonString(text)))")
  }
  func handleSharing(_ input: Any) {
    if input as? String == "host" {
      share()
      return
    }
    guard let args = input as? [String: Any], let op = args["op"] as? String else { return }
    switch op {
    case "close", "hide": closeSharing()
    case "rect":
      func number(_ key: String) -> CGFloat { CGFloat((args[key] as? NSNumber)?.doubleValue ?? -1) }
      let x = number("left")
      let y = number("top")
      let w = number("width")
      let h = number("height")
      guard let qr = sharing.qr,
        w >= 100, h >= 100, w <= 260, h <= 260, abs(w - h) < 2, x >= 0, y >= 0,
        x + w <= web.bounds.width, y + h <= web.bounds.height
      else {
        sharing.qr?.isHidden = true
        return
      }
      let size = min(w, h).rounded(.down)
      let top = web.isFlipped ? y : web.bounds.height - y - size
      qr.frame = NSRect(x: x.rounded(), y: top.rounded(), width: size, height: size)
      qr.isHidden = false
    default:
      guard NSApp.isActive, window.isKeyWindow, window.attachedSheet == nil, !startingHost else {
        return
      }
      if op == "compute-project", process?.isRunning == true {
        let picker = NSOpenPanel()
        picker.canChooseFiles = false
        picker.canChooseDirectories = true
        picker.allowsMultipleSelection = false
        picker.prompt = riffText("Проверить проект", "Inspect Project")
        picker.message = riffText(
          "Выбери отдельную доверенную копию проекта с riff.compute.json.",
          "Choose a dedicated trusted project with riff.compute.json.")
        let generation = sharing.generation
        picker.beginSheetModal(for: window) { [weak self] result in
          guard let self, result == .OK, let url = picker.url,
            self.sharing.generation == generation, self.process?.isRunning == true
          else { return }
          self.web.evaluateJavaScript("window.riffComputePicked?.(\(jsonString(url.path)))")
        }
      } else if op == "folder", process?.isRunning != true, !sharing.interfaces.isEmpty {
        let chooser = NSOpenPanel()
        chooser.canChooseFiles = false
        chooser.canChooseDirectories = true
        chooser.prompt = riffText("Выбрать папку", "Choose Folder")
        chooser.directoryURL = sharing.folder
        let generation = sharing.generation
        chooser.beginSheetModal(for: window) { [weak self] result in
          guard let self, result == .OK, let url = chooser.url,
            self.sharing.generation == generation
          else { return }
          self.sharing.folder = url
          self.web.evaluateJavaScript(
            "window.coveFolderPicked(\(jsonString(url.lastPathComponent)))")
        }
      } else if op == "start", process?.isRunning != true {
        guard let folder = sharing.folder, let index = args["index"] as? Int,
          sharing.interfaces.indices.contains(index),
          let address = sharing.interfaces[index]["address"], let raw = args["name"] as? String,
          let primary = args["primary"] as? Bool, let agents = args["agents"] as? Bool,
          let devices = args["devices"] as? Bool
        else {
          shareError(
            riffText(
              "Выбери рабочую папку и подключение.", "Choose a working folder and a connection."))
          return
        }
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 54,
          name.rangeOfCharacter(from: .controlCharacters) == nil
        else {
          shareError(riffText("Проверь имя Мака.", "Check the Mac name."))
          return
        }
        let local = sharing.interfaces[index]["kind"] == "local"
        let bind = address.contains(":") ? "[\(address)]:0" : address + ":0"
        if devices && !local && !CGPreflightScreenCaptureAccess() {
          _ = CGRequestScreenCaptureAccess()
        }
        launch(
          Sharing(
            address: bind, project: folder.path, name: name, primary: primary && !local,
            agents: agents, devices: devices, lanInterface: sharing.interfaces[index]["interface"]),
          quiet: false)
      } else if op == "refresh", process?.isRunning == true {
        share()
      } else if op == "copy", let code = sharing.code, sharing.expires > Date() {
        let board = NSPasteboard.general
        board.clearContents()
        guard board.setString(code, forType: .string) else { return }
        let count = board.changeCount
        DispatchQueue.main.asyncAfter(deadline: .now() + sharing.expires.timeIntervalSinceNow) {
          if board.changeCount == count { board.clearContents() }
        }
        web.evaluateJavaScript("window.coveInviteCopied()")
      }
    }
  }
  @objc func share() {
    if startingHost {
      shareError(
        riffText(
          "Сервер запускается. Попробуй через пару секунд.",
          "The server is starting. Try again in a few seconds."))
      return
    }
    if sharing.issuing { return }
    if !window.isKeyWindow { reopenWindow() }
    if process?.isRunning == true {
      closeSharing()
      sharing.issuing = true
      web.evaluateJavaScript("window.coveInvitePending()")
      let generation = sharing.generation
      requestInvitationState("invite") { [weak self] reply in
        guard let self else { return }
        guard self.sharing.generation == generation else { return }
        self.sharing.issuing = false
        guard let code = reply?["code"] as? String else {
          if reply?["error"] as? String == "lan_unavailable" {
            self.shareError(
              riffText(
                "Сервер пока недоступен в выбранной сети. Локальные чаты работают. Повтори после подключения.",
                "The server is unavailable on the selected network. Local chats still work. Retry after reconnecting."))
            return
          }
          self.shareError(
            riffText(
              "Не удалось создать QR. Проверь состояние хоста.",
              "Couldn’t create a QR code. Check the host status."))
          return
        }
        self.showCode(code)
      }
      return
    }
    closeSharing()
    let response = invokeRust("{\"op\":\"interfaces\"}")
    let options =
      (try? JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])?["data"]
      as? [[String: String]] ?? []
    sharing.interfaces = options
    let fields: [String: Any] = [
      "name": Host.current().localizedName ?? "Mac", "interfaces": options,
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: fields),
      let json = String(data: data, encoding: .utf8)
    else { return }
    web.evaluateJavaScript("window.coveSetup(\(json))")
  }
  func syncLAN() {
    guard !startingHost, resume?.followLAN != nil else { return }
    requestInvitationState("lan_status") { [weak self] reply in
      guard let self, let reply, var saved = self.resume, saved.updateLAN(reply) else { return }
      self.resume = saved
      self.saveWorkspace()
    }
  }
  private func requestInvitationState(_ command: String, done: @escaping ([String: Any]?) -> Void) {
    guard let requests, let replies, let running = process, running.isRunning else {
      done(nil)
      return
    }
    controlQueue.async { [weak self] in
      let result = try? replies.request(command, on: requests)
      DispatchQueue.main.async {
        guard self?.process === running, running.isRunning else {
          done(nil)
          return
        }
        done(result)
      }
    }
  }
  func showCode(_ code: String) {
    closeSharing()
    let qr = CIFilter.qrCodeGenerator()
    qr.message = Data(code.utf8)
    qr.correctionLevel = "M"
    guard let source = qr.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)),
      let image = CIContext().createCGImage(source, from: source.extent)
    else {
      shareError(riffText("Не удалось отобразить код.", "Couldn’t display the code."))
      return
    }
    let view = NSImageView(frame: .zero)
    view.image = NSImage(cgImage: image, size: source.extent.size)
    view.imageScaling = .scaleProportionallyUpOrDown
    view.isHidden = true
    web.addSubview(view, positioned: .above, relativeTo: nil)
    sharing.qr = view
    sharing.code = code
    sharing.expires = Date().addingTimeInterval(180)
    let name = resume?.name ?? "Mac"
    let generation = sharing.generation
    web.evaluateJavaScript("window.coveInvite({name:\(jsonString(name)),seconds:180})")
    sharing.timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
      guard let self, self.sharing.generation == generation else {
        timer.invalidate()
        return
      }
      if self.sharing.expires <= Date() || self.process?.isRunning != true {
        self.closeSharing()
        self.web.evaluateJavaScript("window.coveInviteEnd(false)")
        return
      }
      guard !self.sharing.reading, !self.sharing.issuing else { return }
      self.sharing.reading = true
      self.requestInvitationState("invite_status") { [weak self] reply in
        guard let self else { return }
        guard self.sharing.generation == generation else { return }
        self.sharing.reading = false
        guard reply?["pending"] as? Bool == false else {
          return
        }
        let used = reply?["redeemed"] as? Bool == true
        self.closeSharing()
        self.web.evaluateJavaScript("window.coveInviteEnd(\(used ? "true" : "false"))")
      }
    }
  }
}
