import Foundation
import UserNotifications

// No real device, notification permission, or user data is needed here.
func invokeRust(_ message: String) -> String { fatalError("unexpected network call") }

@main struct AgentAlertsTest {
  static func main() throws {
    let home = String(repeating: "A", count: 43)
    let remote = String(repeating: "B", count: 43)
    let both = [home, remote]
    let chat = "chat-1"
    func row(_ status: String, _ event: String, _ profile: String? = nil) -> AlertFeed.Row {
      .init(
        chat: chat, status: status, event: event, alias: "Private name", agent: "Codex",
        profile: profile)
    }
    func node(_ host: String, _ rev: String, _ rows: [AlertFeed.Row]) -> AlertFeed.Node {
      .init(host: host, state: .init(mac: "Mac", rev: rev, rows: rows))
    }
    var ledger = AlertLedger()
    func run(_ nodes: [AlertFeed.Node], _ hosts: [String]? = nil) -> [AlertLedger.Change] {
      ledger.apply(.init(hosts: hosts ?? both, nodes: nodes, online: nodes.map(\.host)), from: home)
    }
    let old = node(home, "a", [row("done", "1")])
    let elsewhere = node(remote, "a", [row("working", "1")])
    precondition(run([old, elsewhere]).isEmpty)
    precondition(run([old, elsewhere]).isEmpty)
    precondition(ledger.identifiers.count == 2)
    let ended = node(remote, "b", [row("done", "1")])
    guard case .show(let event) = run([ended]).first else { fatalError("missed result") }
    precondition(event.target.host == remote && event.target.chat == chat)
    precondition(!event.row.waiting)
    precondition(run([]).isEmpty)
    precondition(ledger.revisions[remote] == "b" && ledger.online == [])
    precondition(run([ended]).isEmpty)
    precondition(run([node(remote, "c", [row("done", "1")])]).isEmpty)
    precondition(run([node(remote, "d", [row("done", "index-1")])]).isEmpty)
    precondition(run([node(remote, "e", [row("done", "2")])]).isEmpty)
    guard case .dismiss(let id) = run([node(remote, "f", [row("working", "3")])]).first else {
      fatalError("stale result")
    }
    precondition(id == event.target.identifier)
    for (i, status) in ["approval", "terminal", "question", "question", "error", "stopped", "done"]
      .enumerated()
    {
      let tag = "s-\(i)"
      guard case .show(let next) = run([node(remote, tag, [row(status, tag)])]).first else {
        fatalError("missing event")
      }
      precondition(next.target == event.target && next.fingerprint != event.fingerprint)
      precondition(next.row.status == status && !next.title.isEmpty)
    }
    guard case .dismiss(let forgotten) = run([], [home]).first else { fatalError("stale peer") }
    precondition(forgotten == id)
    precondition(run([node(remote, "f", [row("question", "3", "codex")])]).isEmpty)
    precondition(run([node(remote, "g", [row("question", "3")])]).count == 1)
    precondition(run([node(remote, "h", [])]).count == 1)
    var replay = AlertLedger()
    _ = replay.apply(.init(hosts: both, nodes: [old], online: both), from: home)
    let transient = node(home, "t", [row("working", "1")])
    _ = replay.apply(.init(hosts: both, nodes: [transient], online: both), from: home)
    let again = replay.apply(.init(hosts: both, nodes: [old], online: both), from: home)
    guard case .dismiss = again.first else { fatalError("replayed result") }
    var child = row("question", "q")
    child.parent = "main"
    let children = node(remote, "child", [child])
    precondition(replay.apply(.init(hosts: both, nodes: [children], online: both), from: home).isEmpty)
    precondition(AgentAlerts.Detail(step: 1, total: 2).suppress("done"))
    precondition(!AgentAlerts.Detail(step: 1, total: 2).suppress("question"))
    var fresh = AlertLedger()
    let seed = AlertFeed(
      hosts: both, nodes: [node(home, "a", [row("question", "1")]), ended], online: both)
    precondition(fresh.apply(seed, from: home).count == 1)
    let privateNote = AgentAlerts.request(
      event, detail: .init(preview: "Sensitive text", topic: "Private project"), previews: false, sound: false)
    precondition(privateNote.trigger == nil && privateNote.content.sound == nil)
    precondition(privateNote.content.body == "Codex · Mac" && privateNote.content.subtitle.isEmpty)
    precondition(
      privateNote.content.userInfo.count == 3
        && AlertTarget(privateNote.content.userInfo) == event.target)
    let visible = AgentAlerts.request(
      event, detail: .init(preview: String(repeating: "Я", count: 300), topic: "Build"), previews: true, sound: true)
    precondition(visible.content.sound != nil && visible.content.body.count == 220 && visible.content.title == "Build")
    precondition(visible.content.subtitle == "Private name · Mac")
    precondition(visible.identifier == privateNote.identifier)
    precondition(AlertTarget(host: home, chat: chat)?.identifier != visible.identifier)
    precondition(AlertTarget(host: home, chat: "../bad") == nil)
    precondition(AlertTarget(host: "bad", chat: chat) == nil)
    print("PASS macOS alert ledger, privacy, deduplication, quiet initial load, offline and unpair")
  }
}
