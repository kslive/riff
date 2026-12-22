import AppKit
import OSLog
import UserNotifications

// Each long read stays on a utility queue. The host already combines local
// and remote updates, including when the window is closed or WebKit is asleep.
private final class AlertStream {
  var ledger = AlertLedger()
  var failures = 0
}

final class AgentAlerts: NSObject, UNUserNotificationCenterDelegate {
  private let center = UNUserNotificationCenter.current()
  private let defaults = UserDefaults.standard
  private var allowed = false
  private var blocked = false
  private var asking = false
  private var failed = false
  private var confirmFirstGrant = false
  private let log = Logger(subsystem: "app.cove.workspace", category: "AgentAlerts")
  private var permissionCheck = 0
  private var wanted: Bool {
    get { defaults.bool(forKey: "riffAgentAlerts") }
    set { defaults.set(newValue, forKey: "riffAgentAlerts") }
  }
  private var previews: Bool {
    defaults.object(forKey: "riffAlertSummaries") as? Bool ?? defaults.bool(forKey: "riffAlertPreviews")
  }
  private var sound: Bool { !defaults.bool(forKey: "riffAlertSilent") }
  private var enabled: Bool { wanted && allowed }
  var watchingInBackground: Bool { enabled && !targets.isEmpty }
  private var streams: [String: AlertStream] = [:]
  private var pending: [String: UUID] = [:]
  private var seen = UserDefaults.standard.stringArray(forKey: "riffAlertSeen") ?? []
  private var focus: String?
  private var targets: Set<String> = []
  private static let testID = "riff.agent.test"
  var changed: (([String: Bool]) -> Void)?
  var open: (([String: String]) -> Void)?
  var isViewing: (() -> Bool)?
  var report: ((String) -> Void)?

  override init() {
    super.init()
    center.delegate = self
  }
  func publish() {
    changed?([
      "enabled": enabled, "blocked": blocked, "preview": previews,
      "sound": sound, "pending": asking, "failed": failed,
    ])
  }
  func refresh() {
    guard !asking else { return }
    permissionCheck += 1
    let check = permissionCheck
    center.getNotificationSettings { [weak self] settings in
      DispatchQueue.main.async {
        guard let self, self.permissionCheck == check else { return }
        let status = settings.authorizationStatus
        self.allowed = status == .authorized || status == .provisional
        self.blocked = status == .denied
        if self.wanted && status == .notDetermined && !self.failed && NSApp.isActive {
          self.asking = true
          self.publish()
          self.log.notice("Requesting notification permission")
          self.center.requestAuthorization(options: [.alert, .sound]) { [weak self] ok, _ in
            DispatchQueue.main.async {
              guard let self else { return }
              self.asking = false
              self.failed = !ok
              self.confirmFirstGrant = ok && self.wanted
              self.log.notice("Notification permission granted: \(ok, privacy: .public)")
              self.refresh()
            }
          }
          return
        }
        if status != .notDetermined { self.failed = false }
        self.updateStreams()
        self.publish()
        if self.confirmFirstGrant {
          self.confirmFirstGrant = false
          self.select("test")
        }
      }
    }
  }
  func select(_ action: String) {
    switch action {
    case "on":
      wanted = true
      failed = false
      if blocked { openSettings() }
      refresh()
    case "off":
      wanted = false
      confirmFirstGrant = false
      updateStreams()
      center.removeAllPendingNotificationRequests()
      center.removeAllDeliveredNotifications()
      seen.removeAll()
      defaults.removeObject(forKey: "riffAlertSeen")
    case "preview", "private":
      defaults.set(action == "preview", forKey: "riffAlertSummaries")
      if action == "private" { defaults.set(false, forKey: "riffAlertPreviews") }
      if !previews {
        pending.removeAll()
        center.removeAllPendingNotificationRequests()
        center.removeAllDeliveredNotifications()
      }
    case "sound", "silent": defaults.set(action == "silent", forKey: "riffAlertSilent")
    case "system": openSettings()
    case "test":
      guard enabled else { return }
      let note = UNMutableNotificationContent()
      note.title = riffText("Уведомления Riff", "Riff notifications")
      note.body = riffText(
        "Здесь появятся вопросы и ответы агентов.", "Agent questions and replies will appear here.")
      if sound { note.sound = .default }
      submit(UNNotificationRequest(identifier: Self.testID, content: note, trigger: nil))
    default: return
    }
    publish()
  }
  private func openSettings() {
    let url = URL(
      string:
        "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=app.cove.workspace"
    )!
    if !NSWorkspace.shared.open(url) {
      report?(
        riffText(
          "Открой Системные настройки → Уведомления → Riff",
          "Open System Settings → Notifications → Riff"))
    }
  }

  func focus(_ value: [String: Any]) {
    let next = AlertTarget(value)?.identifier
    guard next != focus else { return }
    focus = next
    clearVisible()
  }
  func clearVisible() {
    if enabled, let focus, isViewing?() == true { dismiss(focus) }
  }
  private func hidden(_ id: String) -> Bool { id == focus && isViewing?() == true }
  private func dismiss(_ id: String) {
    pending[id] = nil
    center.removePendingNotificationRequests(withIdentifiers: [id])
    center.removeDeliveredNotifications(withIdentifiers: [id])
  }
  func sources(owner: String?, primary: Bool) {
    if primary, let owner {
      targets = [owner]
    } else {
      let raw = invokeRust(#"{"op":"hosts"}"#)
      guard let result = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
        let hosts = result["data"] as? [[String: Any]]
      else { return }
      targets = Set(hosts.compactMap { $0["host"] as? String })
    }
    updateStreams()
  }
  private func updateStreams() {
    let active = enabled ? targets : []
    for key in Set(streams.keys).subtracting(active) {
      if let old = streams.removeValue(forKey: key) {
        for id in old.ledger.identifiers { dismiss(id) }
      }
    }
    for key in active where streams[key] == nil {
      let stream = AlertStream()
      streams[key] = stream
      watch(key, stream)
    }
  }
  private static func call(_ host: String, _ query: [String: Any]) -> Data? {
    let packet: [String: Any] = ["op": "call", "host": host, "request": query]
    guard let data = try? JSONSerialization.data(withJSONObject: packet) else { return nil }
    return Data(invokeRust(String(decoding: data, as: UTF8.self)).utf8)
  }
  private struct Reply<T: Decodable>: Decodable { let data: T }
  private func watch(_ source: String, _ stream: AlertStream) {
    guard streams[source] === stream else { return }
    var query: [String: Any] = [
      "type": "notification_watch", "since": stream.ledger.revisions,
      "wait": stream.ledger.revisions.isEmpty ? 0 : 25,
    ]
    if let online = stream.ledger.online { query["online"] = online }
    DispatchQueue.global(qos: .utility).async { [weak self, query] in
      let feed = Self.call(source, query).flatMap {
        try? JSONDecoder().decode(Reply<AlertFeed>.self, from: $0).data
      }
      DispatchQueue.main.async {
        guard let self, self.streams[source] === stream else { return }
        guard let feed else {
          stream.failures = min(5, stream.failures + 1)
          DispatchQueue.main.asyncAfter(deadline: .now() + Double(1 << stream.failures)) {
            [weak self] in
            self?.watch(source, stream)
          }
          return
        }
        stream.failures = 0
        for change in stream.ledger.apply(feed, from: source) {
          switch change {
          case .dismiss(let id): self.dismiss(id)
          case .show(let event): self.show(event, source: source)
          }
        }
        self.watch(source, stream)
      }
    }
  }
  struct Detail: Decodable {
    var stale: Bool?
    var preview, topic, action: String?
    var step, total, results, actions: Int?

    // Older hosts may signal the end of one reply in the middle of a plan.
    func suppress(_ status: String) -> Bool {
      if stale == true { return true }
      if status == "done", let step, let total, step < total { return true }
      return false
    }

    var facts: String {
      var parts: [String] = []
      if let step, let total, total > 0 {
        parts.append(riffText("Шаги \(step)/\(total)", "Steps \(step)/\(total)"))
      }
      if let results, results > 0 {
        parts.append(riffText("Вложения \(results)", "Files \(results)"))
      }
      if parts.isEmpty, let actions, actions > 0 {
        parts.append(riffText("Действия \(actions)", "Actions \(actions)"))
      }
      return parts.joined(separator: " · ")
    }

    func hint(_ status: String) -> String {
      switch (status, action) {
      case ("approval", "command"): return riffText("Проверь команду перед запуском", "Review the command before running it")
      case ("approval", "files"): return riffText("Проверь изменения в файлах", "Review the file changes")
      case ("approval", "access"): return riffText("Проверь запрос доступа", "Review the access request")
      case ("approval", "proposal"): return riffText("Проверь предложение Ассистента", "Review the Assistant’s proposal")
      case ("error", "busy"): return riffText("Чат занят. Сообщение не отправлено.", "Chat busy. Message not sent.")
      case ("error", "unsent"): return riffText("Не удалось отправить сообщение", "Couldn’t send the message")
      case ("error", "restart"): return riffText("Сервер перезапущен. Продолжи задачу в чате.", "The server restarted. Resume the task in chat.")
      case ("error", "blocked"): return riffText("Агент не может продолжить работу", "The agent cannot continue")
      case ("done", _) where !facts.isEmpty: return facts
      default: return ""
      }
    }
  }
  private func show(_ event: AgentEvent, source: String) {
    let id = event.target.identifier
    guard !seen.contains(event.fingerprint) else { return }
    dismiss(id)
    if hidden(id) {
      remember(event)
      return
    }
    let token = UUID()
    pending[id] = token
    // Validate the event and request text only on opt-in. Time out to a
    // status-only banner if the machine went offline after the update.
    let deliver: (Detail?) -> Void = { [weak self] detail in
      guard let self, self.enabled, self.pending[id] == token else { return }
      self.pending[id] = nil
      guard detail?.suppress(event.row.status) != true else { return }
      self.remember(event)
      guard !self.hidden(id) else { return }
      self.submit(
        Self.request(event, detail: detail ?? Detail(), previews: self.previews, sound: self.sound))
    }
    if event.row.event.hasPrefix("index-") || event.row.status == "terminal" {
      deliver(nil)
      return
    }
    let target = event.target
    let query: [String: Any] = [
      "type": "notification_detail", "id": target.chat, "profile": target.profile,
      "event": event.row.event, "status": event.row.status, "preview": previews,
    ]
    let packet: [String: Any] =
      source == target.host ? query : ["type": "route", "host": target.host, "request": query]
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { deliver(nil) }
    DispatchQueue.global(qos: .utility).async {
      let detail = Self.call(source, packet).flatMap {
        try? JSONDecoder().decode(Reply<Detail>.self, from: $0).data
      }
      DispatchQueue.main.async { deliver(detail) }
    }
  }
  private func remember(_ event: AgentEvent) {
    seen = Array((seen + [event.fingerprint]).suffix(256))
    defaults.set(seen, forKey: "riffAlertSeen")
  }
  static func request(_ event: AgentEvent, detail: Detail, previews: Bool, sound: Bool)
    -> UNNotificationRequest
  {
    let note = UNMutableNotificationContent()
    let status = event.row.status
    let source = event.source(previews: previews)
    let topic = previews ? String((detail.topic ?? "").prefix(68)) : ""
    let allowed = status == "done" || status == "question" || (status == "error" && detail.action == "blocked")
    let summary = previews && allowed ? String((detail.preview ?? "").prefix(220)) : ""
    let content = summary.isEmpty ? detail.hint(status) : summary
    let heading = status == "error" && detail.action == "blocked"
      ? riffText("Нужна помощь", "Needs attention") : event.title
    if status == "done" && (!topic.isEmpty || !content.isEmpty) {
      note.title = topic.isEmpty ? source : topic
      note.body = content.isEmpty ? source : content
      if !topic.isEmpty && !content.isEmpty { note.subtitle = source }
    } else {
      note.title = topic.isEmpty ? heading : heading + " · " + topic
      if !content.isEmpty { note.subtitle = source }
      note.body = content.isEmpty ? source : content
    }
    if sound { note.sound = .default }
    note.userInfo = event.target.info
    note.threadIdentifier = event.target.identifier
    return UNNotificationRequest(identifier: event.target.identifier, content: note, trigger: nil)
  }
  private func submit(_ request: UNNotificationRequest) {
    let test = request.identifier == Self.testID
    center.add(request) { [weak self] error in
      if test, error == nil {
        self?.log.notice("Notification Center accepted the test request")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
          self?.center.getDeliveredNotifications { [weak self] notifications in
            if notifications.contains(where: { $0.request.identifier == Self.testID }) {
              self?.log.notice("Test notification visible in Notification Center")
            }
          }
        }
      }
      guard error != nil else { return }
      DispatchQueue.main.async {
        self?.report?(
          riffText(
            "Не удалось отправить уведомление. Проверь настройки macOS.",
            "Couldn’t send a notification. Check macOS settings."))
        self?.refresh()
      }
    }
  }
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let id = notification.request.identifier
    DispatchQueue.main.async { [weak self] in
      guard let self, self.enabled, !self.hidden(id) else {
        completion([])
        return
      }
      completion(self.sound ? [.banner, .list, .sound] : [.banner, .list])
    }
  }
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completion: @escaping () -> Void
  ) {
    let request = response.notification.request
    guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else {
      completion()
      return
    }
    DispatchQueue.main.async { [weak self] in
      defer { completion() }
      if request.identifier == Self.testID {
        self?.open?(["settings": "true"])
      } else if let target = AlertTarget(request.content.userInfo),
        target.identifier == request.identifier
      {
        self?.open?(target.info)
      }
    }
  }
}
