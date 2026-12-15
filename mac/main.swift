import AppKit
import CoreImage.CIFilterBuiltins
import WebKit

let smoke = CommandLine.arguments.contains("--self-test")
func jsonString(_ s: String) -> String {
  String(data: try! JSONEncoder().encode(s), encoding: .utf8)!
}
func invokeRust(_ message: String) -> String {
  guard let result = message.withCString({ cove_call($0) }) else { return "{}" }
  defer { cove_release(result) }
  return String(cString: result)
}

final class Workspace: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate
{
  let exports=Transfers()
  var web: WKWebView!
  var window: NSWindow!
  var process: Process?
  var pending: [String] = []
  var requests: FileHandle?
  var replies: FileHandle?
  var issuing = false
  var until = Date.distantPast
  let bridgeQueue = DispatchQueue(
    label: "Cove client", qos: .userInitiated, attributes: .concurrent)

  func applicationDidFinishLaunching(_ n: Notification) {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = smoke ? .nonPersistent() : .default()
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    let box = NSRect(x: 0, y: 0, width: 1280, height: 840)
    window = NSWindow(
      contentRect: box,
      styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.title = "Cove"
    window.minSize = NSSize(width: 348, height: 410)
    window.styleMask.remove(.fullSizeContentView)
    window.isReleasedWhenClosed = false
    config.userContentController.add(self, name: "cove")
    config.userContentController.add(self, name: "host")
    web = WKWebView(frame: box, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate=self
    window.contentView = web
    window.center()
    let main = NSMenu()
    let actions = NSMenu()
    actions.addItem(withTitle: "Подключить Mac…", action: #selector(pair), keyEquivalent: "n")
      .target = self
    actions.addItem(
      withTitle: "Приглашение с этого Mac…", action: #selector(share), keyEquivalent: "i"
    ).target = self
    actions.addItem(withTitle: "Остановить хост…", action: #selector(stop), keyEquivalent: "")
      .target = self
    actions.addItem(.separator())
    actions.addItem(
      withTitle: "Выйти из Cove", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"
    )
    let root = NSMenuItem()
    main.addItem(root)
    root.submenu = actions
    let edit = NSMenu(title: "Правка")
    for (t, a, k) in [
      ("Отменить", "undo:", "z"), ("Вырезать", "cut:", "x"), ("Копировать", "copy:", "c"),
      ("Вставить", "paste:", "v"), ("Выделить всё", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: t, action: NSSelectorFromString(a), keyEquivalent: k)
    }
    let item = NSMenuItem()
    main.addItem(item)
    item.submenu = edit
    NSApp.mainMenu = main
    guard let path = Bundle.main.url(forResource: "cove", withExtension: "html"),
      let page = try? String(contentsOf: path, encoding: .utf8)
    else { exit(2) }
    web.loadHTMLString(page, baseURL: URL(string: "https://cove.invalid/"))
    if smoke {
      DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
        fputs("WebKit smoke timeout\n", stderr)
        exit(3)
      }
    } else {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }
  }
  func webView(
    _ view: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let url = action.request.url?.absoluteString
    let ok =
      (action.targetFrame?.isMainFrame == true
        && (url == "https://cove.invalid/" || url == "about:blank"))
      || (action.targetFrame?.isMainFrame == false && url == "about:srcdoc")
    decisionHandler(ok ? .allow : .cancel)
  }
  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
    guard smoke else { return }
    view.callAsyncJavaScript(
      """
      variant('studio');draw();
      for(let i=0;i<60&&!frameLoaded;i++)await new Promise(r=>setTimeout(r,50));
      return [document.querySelectorAll('.chat-row').length,typeof Terminal,typeof window.coveReply,
      typeof window.webkit.messageHandlers.cove,frameLoaded,document.querySelector('.title')?.textContent].join('|')
      """, arguments: [:], in: nil, in: .page
    ) { result in
      guard case .success(let value) = result, let s = value as? String,
        s.contains("9|function|function|object|true|")
      else {
        print("WebKit failed", String(describing: result))
        exit(4)
      }
      print("PASS WebKit", s)
      view.callAsyncJavaScript(
        "return await bridge({op:'forget',host:'test'})", arguments: [:], in: nil, in: .page
      ) { answer in
        switch answer {
        case .success(let value) where value as? Bool == true:
          print("PASS WebKit to native Rust bridge")
          exit(0)
        default:
          print("bridge failed")
          exit(5)
        }
      }
    }
  }
  func userContentController(
    _ content: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, message.webView === web else { return }
    if message.name == "host" {
      if !smoke { share() }
      return
    }
    guard let data = message.body as? [String: Any], let id = data["id"] as? Int,
      let text = data["message"] as? String, text.utf8.count <= 3_200_000
    else { return }
    bridgeQueue.async { [weak self] in
      if let cmd=try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String:Any],
        let op=cmd["op"] as? String, op.hasPrefix("file_") {
         self?.receiveFile(cmd,id)
         return
      }
      self?.reply(id,invokeRust(text))
    }
  }
  @objc func pair() { web.evaluateJavaScript("window.enterNative();nativeGo('pair')") }
  func alert(_ title: String, _ description: String) {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = description
    a.runModal()
  }
  @objc func stop() {
    guard let p = process, p.isRunning else { return }
    let a = NSAlert()
    a.messageText = "Остановить хост?"
    a.informativeText = "Подключения и удалённые терминалы этого хоста будут закрыты."
    a.addButton(withTitle: "Отмена")
    a.addButton(withTitle: "Остановить")
    if a.runModal() == .alertSecondButtonReturn {
      requests?.closeFile()
      requests = nil
      replies = nil
      process = nil
      pending = []
    }
  }

  @objc func share() {
    if process?.isRunning == true {
      guard !issuing, let requests, let replies, let running = process else { return }
      issuing = true
      bridgeQueue.async { [weak self] in
        let code: String? = {
          do { try requests.write(contentsOf: Data("invite\n".utf8)) } catch { return nil }
          var data = Data()
          while !data.contains(10) && data.count < 4096 {
            guard let part = try? replies.read(upToCount: 4096), !part.isEmpty else { return nil }
            data.append(part)
          }
          return (try? JSONSerialization.jsonObject(with: data) as? [String:Any])?["code"] as? String
        }()
        DispatchQueue.main.async {
          guard let self else { return }
          self.issuing = false
          guard self.process === running, running.isRunning else { return }
          guard let code else {
            self.alert("Не удалось создать QR", "Уже подключённые устройства сохраняют доступ.")
            return
          }
          self.pending = [code]
          self.until = Date().addingTimeInterval(180)
          self.showCode()
        }
      }
      return
    }
    let chooser = NSOpenPanel()
    chooser.canChooseFiles = false
    chooser.canChooseDirectories = true
    chooser.prompt = "Выбрать проект"
    guard chooser.runModal() == .OK, let project = chooser.url else { return }
    let box = NSAlert()
    box.messageText = "Разрешить подключение к этому Mac"
    box.informativeText =
      "В локальной сети другие устройства видят имя Мака. Для доступа нужен одноразовый QR или код."
    let response = invokeRust("{\"op\":\"interfaces\"}")
    let network =
      (try? JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])?["data"]
      as? [[String: String]] ?? []
    let address = NSPopUpButton(frame: .zero, pullsDown: false)
    for item in network {
      guard let ip = item["address"] else { continue }
      let kind =
        item["kind"] == "lan"
        ? "Локальная сеть" : item["kind"] == "tailnet" ? "Tailscale" : "Только этот Mac"
      address.addItem(withTitle: "\(kind) · \(ip)")
      address.lastItem?.representedObject = ip
    }
    let label = NSTextField(string: "Mac")
    let shell = NSButton(
      checkboxWithTitle: "Терминал и агенты · полные права пользователя", target: nil, action: nil)
    let devices = NSButton(
      checkboxWithTitle: "Снимки симуляторов и тапы Android", target: nil, action: nil)
    devices.state = .on
    let stack = NSStackView(views: [
      NSTextField(labelWithString: "Имя"), label, NSTextField(labelWithString: "Сеть"), address,
      shell, devices,
    ])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 6
    stack.frame = NSRect(x: 0, y: 0, width: 367, height: 182)
    label.widthAnchor.constraint(equalToConstant: 328).isActive = true
    address.widthAnchor.constraint(equalToConstant: 328).isActive = true
    box.accessoryView = stack
    box.addButton(withTitle: "Создать")
    box.addButton(withTitle: "Отмена")
    guard box.runModal() == .alertFirstButtonReturn else { return }
    let host = Process()
    let pipe = Pipe()
    host.executableURL = Bundle.main.executableURL!.deletingLastPathComponent()
      .appendingPathComponent("cove-host")
    guard let ip = address.selectedItem?.representedObject as? String else { return }
    let addr = ip + ":0"
    var args = [
      "host", "--bind", addr, "--project", project.path, "--name", label.stringValue, "--clients",
      "2", "--json", "--control",
    ]
    if shell.state == .on { args += ["--terminal", "--agents", "--usage"] }
    if devices.state == .on { args.append("--devices") }
    let home = FileManager.default.homeDirectoryForCurrentUser
    let base = home.appendingPathComponent("Library/Application Support/Cove")
    let panels = base.appendingPathComponent("panels")
    do {
      try FileManager.default.createDirectory(
        at: panels, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      args += ["--panels", panels.path]
      var env = ProcessInfo.processInfo.environment
      env["PATH"] = [
        home.path + "/.local/bin", home.path + "/.bun/bin", home.path + "/.cargo/bin",
        home.path + "/Library/Android/sdk/platform-tools", "/opt/homebrew/bin", "/usr/local/bin",
        env["PATH"] ?? "/usr/bin:/bin",
      ].joined(separator: ":")
      host.environment = env
      host.arguments = args
      let control = Pipe()
      host.standardInput = control
      host.standardOutput = pipe
      host.standardError = FileHandle.nullDevice
      try host.run()
      process = host
      requests = control.fileHandleForWriting
      replies = pipe.fileHandleForReading
      var data = Data()
      let file = pipe.fileHandleForReading
      while data.filter({ $0 == 10 }).count < 2 && data.count < 2_000_000 {
        let bytes = file.availableData
        if bytes.isEmpty { break }
        data.append(bytes)
      }
      pending = data.split(separator: 10).compactMap { chunk in
        (try? JSONSerialization.jsonObject(with: Data(chunk)) as? [String: Any])?["code"] as? String
      }
      guard pending.count == 2 else {
        if host.isRunning { host.terminate() }
        alert("Не удалось запустить хост", "Проверь выбранную сеть и права на папку проекта.")
        return
      }
      until = Date().addingTimeInterval(180)
      let local = pending.removeFirst()
      web.evaluateJavaScript(
        "window.enterNative();nativeGo('pair');window.coveScan(\(jsonString(local)));pairHost()")
      showCode()
    } catch { alert("Не удалось запустить хост", error.localizedDescription) }
  }
  func showCode() {
    let code = pending.removeFirst()
    let qr = CIFilter.qrCodeGenerator()
    qr.message = Data(code.utf8)
    qr.correctionLevel = "M"
    guard let image = qr.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)),
      let cg = CIContext().createCGImage(image, from: image.extent)
    else { return }
    let alert = NSAlert()
    alert.messageText = "Подключить устройство к Cove"
    alert.informativeText =
      "Одноразовый доступ. Осталось \(max(0,Int(until.timeIntervalSinceNow))) с. Не пересылай код и не показывай его другим."
    let container = NSView(frame: NSRect(x: 0, y: 0, width: 312, height: 312))
    container.wantsLayer = true
    container.layer?.backgroundColor = NSColor.white.cgColor
    let img = NSImageView(frame: NSRect(x: 24, y: 24, width: 264, height: 264))
    img.image = NSImage(cgImage: cg, size: NSSize(width: 264, height: 264))
    container.addSubview(img)
    alert.accessoryView = container
    alert.addButton(withTitle: "Готово")
    alert.addButton(withTitle: "Скопировать код")
    if alert.runModal() == .alertSecondButtonReturn && until > Date() {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(code, forType: .string)
    }
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func applicationWillTerminate(_ n: Notification) {
    requests?.closeFile()
  }
}
let application = NSApplication.shared
let delegate = Workspace()
application.setActivationPolicy(smoke ? .prohibited : .regular)
application.delegate = delegate
application.run()
