import CryptoKit
import Foundation

// Keep the background feed independent of WebKit. It contains only event metadata.
struct AlertFeed: Decodable {
  struct Row: Decodable {
    let chat, status, event: String
    let alias, agent, profile: String?
    var parent: String?

    var waiting: Bool { ["question", "approval", "terminal"].contains(status) }
    var finished: Bool { ["done", "stopped", "error"].contains(status) }
  }
  struct State: Decodable {
    let mac, rev: String
    let rows: [Row]
  }
  struct Node: Decodable {
    let host: String
    let state: State
  }
  let hosts: [String]
  let nodes: [Node]
  let online: [String]?
}

struct AlertTarget: Equatable {
  let host, chat, profile: String
  static let prefix = "riff.agent."

  static func hash(_ text: String) -> String {
    SHA256.hash(data: Data(text.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
  }
  var identifier: String { Self.prefix + Self.hash(host + "\n" + chat) }
  var info: [String: String] { ["host": host, "chat": chat, "profile": profile] }
  init?(host: String, chat: String, profile: String = "") {
    let allowed = CharacterSet(
      charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
    guard host.utf8.count == 43, host.unicodeScalars.allSatisfy(allowed.contains),
      (1...64).contains(chat.utf8.count), chat != ".", chat != "..",
      chat.unicodeScalars.allSatisfy({ $0 == "." || allowed.contains($0) }),
      profile.utf8.count <= 128
    else { return nil }
    self.host = host
    self.chat = chat
    self.profile = profile
  }
  init?(_ info: [AnyHashable: Any]) {
    guard let host = info["host"] as? String, let chat = info["chat"] as? String else { return nil }
    self.init(host: host, chat: chat, profile: info["profile"] as? String ?? "")
  }
}

struct AgentEvent {
  let target: AlertTarget
  let mac: String
  let row: AlertFeed.Row
  var fingerprint: String {
    AlertTarget.hash(target.identifier + "\n" + row.status + "\n" + row.event)
  }
  var title: String {
    switch row.status {
    case "question": return riffText("Агент ждёт ответа", "Your agent has a question")
    case "approval": return riffText("Нужно разрешение", "Approval needed")
    case "terminal": return riffText("Запрос на запуск терминала", "Terminal requested")
    case "done": return riffText("Новый ответ", "New reply")
    case "stopped": return riffText("Запрос остановлен", "Request stopped")
    default: return riffText("Агент не завершил запрос", "Agent couldn’t finish the request")
    }
  }
  func source(previews: Bool) -> String {
    let who = previews && row.alias?.isEmpty == false ? row.alias : row.agent
    return [who, mac].compactMap { part in
      guard let part, !part.isEmpty else { return nil }
      return String(part.prefix(64)).components(separatedBy: .newlines).joined(separator: " ")
    }.joined(separator: " · ")
  }
}

// A peer that is offline stays in hosts. Forget it only when it is unpaired.
// Newly seen hosts report outstanding questions, never their backlog of replies.
struct AlertLedger {
  struct Entry {
    let status, event: String
    let last: String?
    func matches(_ row: AlertFeed.Row) -> Bool {
      // Old servers use an edit timestamp. Renames and settings changes
      // can change it without a new turn or question.
      status == row.status
        && (event == row.event || event.hasPrefix("index-") || row.event.hasPrefix("index-"))
    }
  }
  enum Change {
    case show(AgentEvent)
    case dismiss(String)
  }
  private var previous: [String: [String: Entry]] = [:]
  private(set) var revisions: [String: String] = [:]
  private(set) var online: [String]?
  var identifiers: Set<String> { Set(previous.values.flatMap { $0.keys }) }

  mutating func apply(_ feed: AlertFeed, from source: String) -> [Change] {
    var changes: [Change] = []
    let hosts = Set(feed.hosts)
    online = feed.online
    for host in Set(previous.keys).subtracting(hosts) {
      if let old = previous.removeValue(forKey: host) {
        changes += old.keys.map(Change.dismiss)
      }
      revisions.removeValue(forKey: host)
    }
    for node in feed.nodes where hosts.contains(node.host) && revisions[node.host] != node.state.rev
    {
      let old = previous[node.host]
      var next: [String: Entry] = [:]
      for row in node.state.rows {
        guard row.parent == nil, node.host == source || row.profile == nil,
          let target = AlertTarget(host: node.host, chat: row.chat, profile: row.profile ?? "")
        else { continue }
        let id = target.identifier
        let prior = old?[id]
        let identity = row.status + "/" + row.event
        let last = row.waiting || row.finished ? identity : prior?.last
        next[id] = Entry(status: row.status, event: row.event, last: last)
        if prior?.matches(row) == true { continue }
        if identity != prior?.last && (row.waiting || (old != nil && row.finished)) {
          changes.append(.show(AgentEvent(target: target, mac: node.state.mac, row: row)))
        } else if prior != nil {
          changes.append(.dismiss(id))
        }
      }
      if let old {
        for id in old.keys where next[id] == nil { changes.append(.dismiss(id)) }
      }
      previous[node.host] = next
      revisions[node.host] = node.state.rev
    }
    return changes
  }
}
