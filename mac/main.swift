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

// Match a WebKit titlebar drag to this window's actual mouse-down event.
final class CoveWindow: NSWindow {
  private var titlePress: NSEvent?
  override func sendEvent(_ event: NSEvent) {
    if event.type == .leftMouseDown {
      titlePress = event.locationInWindow.y >= frame.height - 46 ? event : nil
    }
    if event.type == .leftMouseUp { titlePress = nil }
    super.sendEvent(event)
  }
  func dragTitle() {
    guard let event = titlePress, NSEvent.pressedMouseButtons & 1 != 0, attachedSheet == nil else {
      return
    }
    titlePress = nil
    performDrag(with: event)
  }
}

final class Workspace: NSObject, NSApplicationDelegate, WKScriptMessageHandler,
  WKNavigationDelegate, NSWindowDelegate
{
  let exports = Transfers()
  let dictation = Dictation()
  let vault = WorkspaceVault()
  private var wake: WakePolicy?
  private var agentAlerts: AgentAlerts?
  private var alertDestination: [String: String]?

  func applicationWillFinishLaunching(_ notification: Notification) {
    guard !smoke else { return }
    let alerts = AgentAlerts()
    agentAlerts = alerts
    alerts.isViewing = { [weak self] in
      guard let window = self?.window else { return false }
      return NSApp.isActive && window.isKeyWindow && window.isVisible && !window.isMiniaturized
        && window.attachedSheet == nil
    }
    alerts.changed = { [weak self] state in
      self?.web?.callAsyncJavaScript("window.riffMacAlerts?.(value)",
        arguments: ["value": state], in: nil, in: .page, completionHandler: nil)
    }
    alerts.report = { [weak self] message in
      self?.web?.callAsyncJavaScript("toast(message)", arguments: ["message": message],
        in: nil, in: .page, completionHandler: nil)
    }
    alerts.open = { [weak self] target in
      self?.alertDestination = target
      self?.openAlertDestination()
    }
  }
  private func openAlertDestination() {
    guard !firstLoad, let target = alertDestination else { return }
    alertDestination = nil
    reopenWindow()
    web.callAsyncJavaScript("window.riffMacOpenAlert(value)", arguments: ["value": target],
      in: nil, in: .page, completionHandler: nil)
  }
  func applicationDidBecomeActive(_ notification: Notification) {
    agentAlerts?.refresh()
  }
  private func updateWakeMenu() {
    guard let wake else { return }
    web.evaluateJavaScript(
      "window.riffWakeState?.(\(jsonString(wake.mode.rawValue)),\(wake.active),\(wake.active != wake.wanted))"
    )
  }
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
          riffText("Не удалось запомнить привязки", "Couldn’t save paired devices"),
          riffText(
            "Проверь доступ Riff к Связке ключей. Для подключения после перезапуска может понадобиться QR.",
            "Check Keychain access for Riff. You may need to scan a QR code again after restarting."
          )
        )
      }
    }
  }
  var web: WKWebView!
  var window: CoveWindow!
  var process: Process?
  // Keep the launch location even if the running bundle is moved to a backup.
  let updateTarget = Bundle.main.bundleURL
  var applyingUpdate = false
  let sharing = SharePanel()
  var requests: FileHandle?
  var replies: HostReplies?
  let controlQueue = DispatchQueue(label: "Riff local host")
  var primaryHost = false
  var startingHost = false
  let bridgeQueue = DispatchQueue(
    label: "Riff client", qos: .userInitiated, attributes: .concurrent)

  private func configureMenus() {
    let main = NSMenu()
    let actions = NSMenu()
    actions.addItem(
      withTitle: riffText("Показать Riff", "Show Riff"), action: #selector(reopenWindow),
      keyEquivalent: "0"
    )
    .target = self
    actions.addItem(
      withTitle: riffText("Закрыть окно", "Close Window"),
      action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    actions.addItem(.separator())
    actions.addItem(
      withTitle: riffText("Подключить Mac…", "Connect a Mac…"), action: #selector(pair),
      keyEquivalent: "n"
    )
    .target = self
    actions.addItem(
      withTitle: riffText("Приглашение с этого Mac…", "Invite from This Mac…"),
      action: #selector(share), keyEquivalent: "i"
    ).target = self
    actions.addItem(
      withTitle: riffText("Остановить хост…", "Stop Host…"), action: #selector(stop),
      keyEquivalent: ""
    )
    .target = self
    actions.addItem(.separator())
    actions.addItem(
      withTitle: riffText("Загрузить обновление из папки…", "Load Update from Folder…"),
      action: #selector(selectRelease),
      keyEquivalent: ""
    ).target = self
    actions.addItem(
      withTitle: riffText("Выйти из Riff", "Quit Riff"),
      action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"
    )
    let root = NSMenuItem()
    main.addItem(root)
    root.submenu = actions
    let edit = NSMenu(title: riffText("Правка", "Edit"))
    for (t, a, k) in [
      (riffText("Отменить", "Undo"), "undo:", "z"), (riffText("Вырезать", "Cut"), "cut:", "x"),
      (riffText("Копировать", "Copy"), "copy:", "c"),
      (riffText("Вставить", "Paste"), "paste:", "v"),
      (riffText("Выделить всё", "Select All"), "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: t, action: NSSelectorFromString(a), keyEquivalent: k)
    }
    let item = NSMenuItem()
    main.addItem(item)
    item.submenu = edit
    NSApp.mainMenu = main
  }

  @objc private func systemLanguageChanged() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if RiffLanguage.choice == .auto { self.configureMenus() }
      self.web.evaluateJavaScript(
        "window.riffSystemLanguage?.(\(jsonString(RiffLanguage.system.rawValue)))")
    }
  }

  func applicationDidFinishLaunching(_ n: Notification) {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = smoke ? .nonPersistent() : .default()
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    let box = NSRect(x: 0, y: 0, width: 1280, height: 840)
    window = CoveWindow(
      contentRect: box,
      styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.title = "Riff"
    window.minSize = NSSize(width: 348, height: 410)
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.titlebarSeparatorStyle = .none
    window.delegate = self
    config.userContentController.add(self, name: "chrome")
    window.isReleasedWhenClosed = false
    config.userContentController.add(self, name: "cove")
    config.userContentController.add(self, name: "host")
    web = WKWebView(frame: box, configuration: config)
    let night = NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    setAppearance(UserDefaults.standard.object(forKey: "coveDark") as? Bool ?? night)
    web.navigationDelegate = self
    web.uiDelegate = self
    window.contentView = web
    window.center()
    configureMenus()
    NotificationCenter.default.addObserver(
      self, selector: #selector(systemLanguageChanged),
      name: NSLocale.currentLocaleDidChangeNotification, object: nil)
    guard let path = Bundle.main.url(forResource: "cove", withExtension: "html"),
      let page = try? String(contentsOf: path, encoding: .utf8)
    else { exit(2) }
    if !smoke {
      wake = WakePolicy()
      wake?.changed = { [weak self] in self?.updateWakeMenu() }
      do { resume = try vault.restore() } catch {
        savedWarning = true
        alert(
          riffText("Привязки недоступны", "Paired devices unavailable"),
          riffText(
            "Не удалось прочитать данные Riff из Связки ключей. Сохранённые данные оставлены без изменений.",
            "Riff couldn’t read the saved devices from Keychain. Your saved data is unchanged.")
        )
      }
    }
    web.loadHTMLString(RiffLanguage.localize(page), baseURL: URL(string: "https://cove.invalid/"))
    if smoke {
      DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
        fputs("WebKit smoke timeout\n", stderr)
        exit(3)
      }
    }
  }
  func setAppearance(_ dark: Bool) {
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    window.backgroundColor = dark ? .black : .white
    web.underPageBackgroundColor = window.backgroundColor
  }
  // A window can stay visible behind another app. WebKit can still
  // report the page as visible and render every decorative frame there.
  private func syncWindowActivity() {
    guard !smoke, let web else { return }
    web.evaluateJavaScript("window.riffKeyWindow?.(\(window.isKeyWindow))")
  }
  func windowDidBecomeKey(_ notification: Notification) {
    syncWindowActivity()
    agentAlerts?.clearVisible()
  }
  func windowDidResignKey(_ notification: Notification) { syncWindowActivity() }
  func windowDidEnterFullScreen(_ notification: Notification) {
    web.evaluateJavaScript("document.body.classList.add('full-screen');geometry()")
  }
  func windowDidExitFullScreen(_ notification: Notification) {
    web.evaluateJavaScript("document.body.classList.remove('full-screen');geometry()")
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
      updateWakeMenu()
      let first = firstLoad
      firstLoad = false
      if first {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
      }
      syncWindowActivity()
      agentAlerts?.refresh()
      agentAlerts?.publish()
      openAlertDestination()
      if first, let config = resume {
        launch(config, quiet: true)
        return
      }
      agentAlerts?.sources(owner: localKey, primary: primaryHost)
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
    if message.name == "chrome", let body = message.body as? [String: Any],
      let focus = body["alertFocus"] as? [String: Any] {
      agentAlerts?.focus(focus)
      return
    }
    if message.name == "chrome", let op = message.body as? String {
      if op == "dark" || op == "light" {
        setAppearance(op == "dark")
        if !smoke { UserDefaults.standard.set(op == "dark", forKey: "coveDark") }
      } else if op.hasPrefix("language:"),
        let value = RiffLanguage(rawValue: String(op.dropFirst("language:".count))),
        value != RiffLanguage.choice
      {
        RiffLanguage.select(value, persist: !smoke)
        configureMenus()
      } else if op.hasPrefix("alerts:"), NSApp.isActive, window.isKeyWindow,
        window.attachedSheet == nil
      {
        agentAlerts?.select(String(op.dropFirst(7)))
      } else if op.hasPrefix("wake:"), NSApp.isActive, window.isKeyWindow,
        window.attachedSheet == nil,
        let mode = WakePolicy.Mode(rawValue: String(op.dropFirst(5)))
      {
        wake?.select(mode)
      } else if op == "drag" {
        window.dragTitle()
      } else if op == "zoom" && window.attachedSheet == nil {
        window.performZoom(nil)
      }
      return
    }
    if message.name == "host" {
      if !smoke { handleSharing(message.body) }
      return
    }
    guard let data = message.body as? [String: Any], let id = data["id"] as? Int,
      let text = data["message"] as? String, text.utf8.count <= 3_200_000
    else { return }
    if let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let op = cmd["op"] as? String, op.hasPrefix("ota_")
    {
      releaseRequest(text, id, op, restartOnly: cmd["restartOnly"] as? Bool == true)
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
        reply(
          id,
          "{\"error\":\(jsonString(riffText("Не удалось открыть ссылку", "Couldn’t open the link")))}"
        )
        return
      }
      reply(id, "{\"data\":true}")
      return
    }
    if !smoke, let cmd = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let op = cmd["op"] as? String, op.hasPrefix("voice_")
    {
      if op == "voice_start", NSApp.isActive, window.isKeyWindow {
        dictation.start(
          cmd["lang"] as? String ?? "system",
          update: { [weak self] phase, words, level, seconds, settled in
            self?.web.callAsyncJavaScript(
              "window.coveVoiceUpdate?.(id,phase,words,level,seconds,settled)",
              arguments: [
                "id": id, "phase": phase, "words": words, "level": level, "seconds": seconds,
                "settled": settled,
              ],
              in: nil, in: .page, completionHandler: nil)
          }
        ) { [weak self] value, error in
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
        let op = cmd["op"] as? String, ["join", "join_server", "forget"].contains(op)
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
    agentAlerts?.sources(owner: localKey, primary: primaryHost)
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
    a.messageText = riffText("Остановить хост?", "Stop the host?")
    a.informativeText =
      riffText(
        "Все подключения и удалённые терминалы закроются. Чтобы подключиться снова, понадобится новый QR.",
        "All connections and remote terminals will close. You’ll need a new QR code to reconnect.")
    a.addButton(withTitle: riffText("Отмена", "Cancel"))
    a.addButton(withTitle: riffText("Остановить", "Stop"))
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
      agentAlerts?.sources(owner: nil, primary: false)
      saveWorkspace()
      requests = nil
      replies = nil
      process = nil
      wake?.work(false)
      closeSharing()
      web.evaluateJavaScript("window.coveLocalReady()")
    }
  }

  func launch(_ config: Sharing, quiet: Bool) {
    guard !applyingUpdate else { return }
    let host = Process()
    let pipe = Pipe()
    host.executableURL = Bundle.main.executableURL!.deletingLastPathComponent()
      .appendingPathComponent("riff-host")
    let addr = config.address
    let follow = config.followLAN
    let count = follow == nil ? 2 : 1
    var args = [
      "host", "--bind", addr, "--project", config.project, "--name", config.name, "--clients",
      String(count), "--json", "--control",
    ]
    if let follow { args += ["--follow-lan", follow] }
    primaryHost = config.primary
    if primaryHost { args.append("--primary") }
    if config.agents { args += ["--terminal", "--agents", "--usage", "--updates"] }
    if config.devices {
      args.append("--devices")
      if !addr.hasPrefix("127.") && !addr.hasPrefix("[::1]") { args.append("--desktop") }
    }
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
      // The host shares its user-level executable discovery with the headless service.
      env["PATH"] =
        "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")
      env["RIFF_WORK_SIGNALS"] = "1"
      host.environment = env
      host.arguments = args
      let control = Pipe()
      host.standardInput = control
      host.standardOutput = pipe
      let events = Pipe()
      let parser = WorkSignals()
      parser.lanChanged = { [weak self] in self?.syncLAN() }
      host.standardError = events
      host.terminationHandler = { [weak self] task in
        DispatchQueue.main.async {
          guard let self, self.process === task else { return }
          self.wake?.work(false)
          self.agentAlerts?.sources(owner: nil, primary: false)
        }
      }
      try host.run()
      try control.fileHandleForWriting.write(contentsOf: secret)
      process = host
      events.fileHandleForReading.readabilityHandler = { [weak self, weak host] file in
        let bytes = file.availableData
        if bytes.isEmpty {
          file.readabilityHandler = nil
          return
        }
        DispatchQueue.main.async {
          guard let self, let host, self.process === host, host.isRunning else { return }
          parser.read(bytes) { self.wake?.work($0) }
        }
      }
      requests = control.fileHandleForWriting
      let reader = HostReplies(pipe.fileHandleForReading)
      replies = reader
      startingHost = true
      let localOnly = addr.hasPrefix("127.") || addr.hasPrefix("[::1]")
      controlQueue.async { [weak self] in
        let connected: (String, Sharing, String?)? = {
          guard let codes = try? reader.initialCodes(count: count) else { return nil }
          let parts = codes[0].split(separator: "/")
          guard parts.count == 4 else { return nil }
          let owner = String(parts[2])
          let join = invokeRust("{\"op\":\"join\",\"code\":\(jsonString(codes[0]))}")
          guard
            let result = try? JSONSerialization.jsonObject(with: Data(join.utf8)) as? [String: Any],
            let meta = result["data"] as? [String: Any], meta["host"] as? String == owner
          else { return nil }
          var saved = config
          if follow == nil { saved.address = String(parts[1]) }
          return (owner, saved, codes.dropFirst().first)
        }()
        DispatchQueue.main.async {
          guard let self else { return }
          self.startingHost = false
          guard self.process === host, host.isRunning, let (owner, saved, code) = connected else {
            self.launchFailed(host, quiet: quiet)
            return
          }
          self.localKey = owner
          self.resume = saved
          self.saveWorkspace()
          self.syncLAN()
          self.syncLinks()
          self.web.evaluateJavaScript(
            "window.coveOwner=\(jsonString(owner));window.coveHostStarted()")
          if !quiet {
            if localOnly {
              self.closeSharing()
              self.web.evaluateJavaScript("window.coveLocalReady()")
            } else if let code {
              self.showCode(code)
            } else {
              self.share()
            }
          }
        }
      }
    } catch { launchFailed(host, quiet: quiet) }
  }
  func launchFailed(_ host: Process, quiet: Bool) {
    if host.isRunning { host.terminate() }
    if process === host {
      requests = nil
      replies = nil
      process = nil
      wake?.work(false)
    }
    if quiet {
      agentAlerts?.sources(owner: nil, primary: false)
      web.evaluateJavaScript("window.coveHostStarted()")
    }
    shareError(
      riffText(
        "Не удалось запустить хост. Проверь выбранную сеть, папку и доступ к Связке ключей.",
        "Couldn’t start the host. Check the network, folder and Keychain access."))
  }
  // Keep the host and any direct notification subscriptions alive on window close.
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    process?.isRunning != true && agentAlerts?.watchingInBackground != true
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    if !flag || window.isMiniaturized { reopenWindow() }
    return true
  }
  func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    guard process?.isRunning == true else { return nil }
    let menu = NSMenu()
    menu.addItem(
      withTitle: riffText("Показать Riff", "Show Riff"), action: #selector(reopenWindow),
      keyEquivalent: ""
    )
    .target = self
    menu.addItem(
      withTitle: riffText("Пригласить устройство…", "Invite a Device…"), action: #selector(share),
      keyEquivalent: ""
    )
    .target = self
    menu.addItem(.separator())
    menu.addItem(
      withTitle: riffText("Остановить хост…", "Stop Host…"), action: #selector(stop),
      keyEquivalent: ""
    ).target =
      self
    return menu
  }
  func applicationDidResignActive(_ notification: Notification) {
    if !smoke { dictation.pauseIfRecording() }
  }
  func applicationWillTerminate(_ n: Notification) {
    closeSharing()
    dictation.cancel()
    wake?.release()
    requests?.closeFile()
  }
}
let application = NSApplication.shared
let delegate = Workspace()
application.setActivationPolicy(smoke ? .prohibited : .regular)
application.delegate = delegate
application.run()
