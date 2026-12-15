import AppKit
import CoreImage.CIFilterBuiltins
import WebKit

if CommandLine.arguments == [CommandLine.arguments[0], "--surface-service"] { Surfaces.serve() }
if CommandLine.arguments == [CommandLine.arguments[0], "--after-update"] {
  AppRelease.waitForParent()
}
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--test-upgrade" {
  do {
    try AppRelease.test(URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true))
    exit(0)
  } catch {
    print("Update self-test failed", error)
    exit(1)
  }
}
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
  let exports = Transfers()
  let dictation = Dictation()
  let vault = WorkspaceVault()
  var localKey: String?
  var resume: Sharing?
  var savedWarning = false
  var firstLoad = true
  func saveWorkspace() {
    if smoke { return }
    do { try vault.save(localKey, resume) } catch {
      if !savedWarning {
        savedWarning = true
        alert(
          "Не удалось запомнить привязки",
          "Проверь доступ Cove к Связке ключей. Для подключения после перезапуска может понадобиться QR."
        )
      }
    }
  }
  var web: WKWebView!
  var window: NSWindow!
  var process: Process?
  var pending: [String] = []
  var requests: FileHandle?
  var replies: FileHandle?
  let controlQueue = DispatchQueue(label: "Cove local host")
  var primaryHost = false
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
    web.uiDelegate = self
    window.contentView = web
    window.center()
    let main = NSMenu()
    let actions = NSMenu()
    actions.addItem(withTitle: "Показать Cove", action: #selector(reopenWindow), keyEquivalent: "0")
      .target = self
    actions.addItem(
      withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    actions.addItem(.separator())
    actions.addItem(withTitle: "Подключить Mac…", action: #selector(pair), keyEquivalent: "n")
      .target = self
    actions.addItem(
      withTitle: "Приглашение с этого Mac…", action: #selector(share), keyEquivalent: "i"
    ).target = self
    actions.addItem(withTitle: "Остановить хост…", action: #selector(stop), keyEquivalent: "")
      .target = self
    actions.addItem(.separator())
    actions.addItem(
      withTitle: "Загрузить обновление из папки…", action: #selector(selectRelease),
      keyEquivalent: ""
    ).target = self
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
    if !smoke {
      do { resume = try vault.restore() } catch {
        savedWarning = true
        alert(
          "Привязки недоступны",
          "Не удалось прочитать данные Cove из Связки ключей. Сохранённые данные оставлены без изменений."
        )
      }
    }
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
    if !smoke {
      // Restore saved peers only after the owner has rejoined. Otherwise the
      // first remote could replace the saved local chat before it is available.
      let first = firstLoad
      firstLoad = false
      if first, let config = resume {
        launch(config, quiet: true)
        if localKey != nil { return }
      }
      web.evaluateJavaScript(
        "window.coveOwner=\(jsonString(localKey ?? ""));window.coveHostStarted()")
      return
    }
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
    if let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let op = cmd["op"] as? String, op.hasPrefix("ota_")
    {
      releaseRequest(text, id, op)
      return
    }
    if let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      cmd["op"] as? String == "open_url"
    {
      guard !smoke, NSApp.isActive, window.isKeyWindow,
        let link = cmd["url"] as? String, link.utf8.count <= 4096,
        let url = URL(string: link), let scheme = url.scheme, ["https", "http"].contains(scheme),
        url.user == nil, url.password == nil, let host = url.host, !host.isEmpty,
        NSWorkspace.shared.open(url)
      else {
        reply(id, "{\"error\":\"Не удалось открыть ссылку\"}")
        return
      }
      reply(id, "{\"data\":true}")
      return
    }
    if !smoke, let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let op = cmd["op"] as? String, op.hasPrefix("voice_")
    {
      if op == "voice_start", NSApp.isActive, window.isKeyWindow {
        dictation.start(cmd["lang"] as? String ?? "system") { [weak self] value, error in
          let result =
            error.isEmpty ? "{\"data\":\(jsonString(value))}" : "{\"error\":\(jsonString(error))}"
          self?.reply(id, result)
        }
      } else {
        if op == "voice_finish" { dictation.finish() } else { dictation.cancel() }
        reply(id, "{\"data\":null}")
      }
      return
    }
    bridgeQueue.async { [weak self] in
      if let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
        let op = cmd["op"] as? String, op.hasPrefix("file_")
      {
        self?.receiveFile(cmd, id)
        return
      }
      let response = invokeRust(text)
      if let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
        let op = cmd["op"] as? String, ["join", "forget"].contains(op)
      {
        DispatchQueue.main.async {
          self?.syncLinks()
          self?.saveWorkspace()
        }
      }
      self?.reply(id, response)
    }
  }
  func syncLinks() {
    guard !smoke, primaryHost, let requests, process?.isRunning == true else { return }
    controlQueue.async {
      guard let stored = cove_save_native() else { return }
      defer { cove_release(stored) }
      let raw = String(cString: stored)
      try? requests.write(contentsOf: Data(("links " + raw + "\n").utf8))
    }
  }
  @objc func reopenWindow() {
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  @objc func pair() {
    reopenWindow()
    web.evaluateJavaScript("window.enterNative();nativeGo('pair')")
  }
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
    a.informativeText =
      "Все подключения и удалённые терминалы закроются. Чтобы подключиться снова, понадобится новый QR."
    a.addButton(withTitle: "Отмена")
    a.addButton(withTitle: "Остановить")
    if a.runModal() == .alertSecondButtonReturn {
      let channel = requests
      controlQueue.sync {
        try? channel?.write(contentsOf: Data("revoke\n".utf8))
        try? channel?.close()
      }
      if let owner = localKey {
        _ = invokeRust("{\"op\":\"forget\",\"host\":\(jsonString(owner))}")
        web.evaluateJavaScript("window.coveOwner='';window.coveHostStopped(\(jsonString(owner)))")
      }
      resume = nil
      localKey = nil
      saveWorkspace()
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
      controlQueue.async { [weak self] in
        let code: String? = {
          do { try requests.write(contentsOf: Data("invite\n".utf8)) } catch { return nil }
          var data = Data()
          while !data.contains(10) && data.count < 4096 {
            guard let part = try? replies.read(upToCount: 4096), !part.isEmpty else { return nil }
            data.append(part)
          }
          return (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["code"]
            as? String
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
      "Подключение по одноразовому QR. После закрытия окна Mac остаётся доступен до выхода из Cove. Отозвать доступ можно через «Остановить хост»."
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
    let label = NSTextField(string: Host.current().localizedName ?? "Mac")
    let primary = NSButton(
      checkboxWithTitle: "Основной Mac · объединить подключённые Маки", target: nil, action: nil)
    primary.state = .on
    let shell = NSButton(
      checkboxWithTitle: "Терминал, агенты и обновление CLI · полные права", target: nil,
      action: nil)
    let devices = NSButton(
      checkboxWithTitle: "Myness · симуляторы, приложения и экраны", target: nil, action: nil)
    devices.state = .on
    let stack = NSStackView(views: [
      NSTextField(labelWithString: "Имя"), label, NSTextField(labelWithString: "Сеть"), address,
      primary, shell, devices,
    ])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 6
    stack.frame = NSRect(x: 0, y: 0, width: 396, height: 211)
    label.widthAnchor.constraint(equalToConstant: 328).isActive = true
    address.widthAnchor.constraint(equalToConstant: 328).isActive = true
    box.accessoryView = stack
    box.addButton(withTitle: "Создать")
    box.addButton(withTitle: "Отмена")
    guard box.runModal() == .alertFirstButtonReturn else { return }
    guard let ip = address.selectedItem?.representedObject as? String else { return }
    let addr = ip.contains(":") ? "[\(ip)]:0" : ip + ":0"
    if devices.state == .on && !CGPreflightScreenCaptureAccess() {
      _ = CGRequestScreenCaptureAccess()
    }
    launch(
      Sharing(
        address: addr, project: project.path, name: label.stringValue,
        primary: primary.state == .on, agents: shell.state == .on, devices: devices.state == .on),
      quiet: false)
  }
  func launch(_ config: Sharing, quiet: Bool) {
    let host = Process()
    let pipe = Pipe()
    host.executableURL = Bundle.main.executableURL!.deletingLastPathComponent()
      .appendingPathComponent("cove-host")
    let addr = config.address
    var args = [
      "host", "--bind", addr, "--project", config.project, "--name", config.name, "--clients",
      "2", "--json", "--control",
    ]
    primaryHost = config.primary
    if primaryHost { args.append("--primary") }
    if config.agents { args += ["--terminal", "--agents", "--usage", "--updates"] }
    if config.devices { args += ["--devices", "--desktop"] }
    let home = FileManager.default.homeDirectoryForCurrentUser
    let base = home.appendingPathComponent("Library/Application Support/Cove")
    let panels = base.appendingPathComponent("panels")
    do {
      try FileManager.default.createDirectory(
        at: panels, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      let state = base.appendingPathComponent("workspaces").appendingPathComponent(config.scope)
      let secret = try vault.derive(config)
      try FileManager.default.createDirectory(
        at: state, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try FileManager.default.createDirectory(
        at: AppRelease.root, withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700])
      args += ["--releases", AppRelease.root.path]
      args += ["--panels", panels.path, "--state", state.path, "--remember"]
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
      try control.fileHandleForWriting.write(contentsOf: secret)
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
      let parts = local.split(separator: "/")
      guard parts.count == 4 else { throw WorkspaceVault.Failure.damaged }
      let owner = String(parts[2])
      let join = invokeRust("{\"op\":\"join\",\"code\":\(jsonString(local))}")
      guard let result = try JSONSerialization.jsonObject(with: Data(join.utf8)) as? [String: Any],
        let meta = result["data"] as? [String: Any], meta["host"] as? String == owner
      else {
        throw WorkspaceVault.Failure.damaged
      }
      localKey = owner
      var saved = config
      saved.address = String(parts[1])
      resume = saved
      saveWorkspace()
      syncLinks()
      web.evaluateJavaScript("window.coveOwner=\(jsonString(owner));window.coveHostStarted()")
      if !quiet { showCode() } else { pending.removeAll() }
    } catch {
      if host.isRunning { host.terminate() }
      alert(
        "Не удалось запустить хост", "Проверь Связку ключей, выбранную сеть и доступ к проекту.")
    }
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
      "Сканируй QR на своём устройстве. Для другого Мака скопируй код и вставь его в Cove через ⌘N."
    let container = NSView(frame: NSRect(x: 0, y: 0, width: 312, height: 312))
    container.wantsLayer = true
    container.layer?.backgroundColor = NSColor.white.cgColor
    let img = NSImageView(frame: NSRect(x: 24, y: 24, width: 264, height: 264))
    img.image = NSImage(cgImage: cg, size: NSSize(width: 264, height: 264))
    container.addSubview(img)
    alert.accessoryView = container
    alert.addButton(withTitle: "Готово")
    alert.addButton(withTitle: "Скопировать код")
    alert.addButton(withTitle: "Новый QR")
    let expires = until
    let render: () -> Void = {
      let seconds = max(0, Int(ceil(expires.timeIntervalSinceNow)))
      img.isHidden = seconds == 0
      alert.buttons[1].isEnabled = seconds > 0
      alert.messageText =
        seconds > 0
        ? String(format: "Приглашение · %d:%02d", seconds / 60, seconds % 60)
        : "Срок приглашения истёк"
    }
    render()
    let timer = Timer(timeInterval: 1, repeats: true) { _ in render() }
    RunLoop.main.add(timer, forMode: .common)
    let choice = alert.runModal()
    timer.invalidate()
    if choice == .alertThirdButtonReturn {
      share()
      return
    }
    if choice == .alertSecondButtonReturn && expires > Date() {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(code, forType: .string)
    }
  }
  // Closing a workspace window must not interrupt a phone's turn or remote PTY.
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    process?.isRunning != true
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    if !flag || window.isMiniaturized { reopenWindow() }
    return true
  }
  func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    guard process?.isRunning == true else { return nil }
    let menu = NSMenu()
    menu.addItem(withTitle: "Показать Cove", action: #selector(reopenWindow), keyEquivalent: "")
      .target = self
    menu.addItem(withTitle: "Пригласить устройство…", action: #selector(share), keyEquivalent: "")
      .target = self
    menu.addItem(.separator())
    menu.addItem(withTitle: "Остановить хост…", action: #selector(stop), keyEquivalent: "").target =
      self
    return menu
  }
  func applicationDidResignActive(_ notification: Notification) {
    if !smoke { dictation.pauseIfRecording() }
  }
  func applicationWillTerminate(_ n: Notification) {
    dictation.cancel()
    requests?.closeFile()
  }
}
let application = NSApplication.shared
let delegate = Workspace()
application.setActivationPolicy(smoke ? .prohibited : .regular)
application.delegate = delegate
application.run()
