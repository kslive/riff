import Foundation

@main struct WakeTest {
  static func main() {
    let name = "app.riff.wake.test." + UUID().uuidString
    let prefs = UserDefaults(suiteName: name)!
    defer { prefs.removePersistentDomain(forName: name) }
    let policy = WakePolicy(prefs)
    precondition(!policy.active && policy.mode == .off)
    let stream = WorkSignals()
    func signal(_ text: String) { stream.read(Data(text.utf8)) { policy.work($0) } }
    var changed = 0
    stream.lanChanged = { changed += 1 }
    signal("xriff:lan\nriff:la")
    precondition(changed == 0)
    signal("n\nriff:land\n")
    precondition(changed == 1 && !policy.busy)
    signal("xriff:work:on\nriff:work:on\n")
    precondition(!policy.active && policy.busy)
    policy.select(.agent)
    precondition(policy.active)
    let pm = Process()
    pm.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
    let pipe = Pipe()
    pm.arguments = ["-g", "assertions"]
    pm.standardOutput = pipe
    try! pm.run()
    let record = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
      .split(separator: "\n").first {
        $0.contains("pid \(ProcessInfo.processInfo.processIdentifier)(")
          && $0.contains("Keep Mac awake")
      }
    pm.waitUntilExit()
    precondition(record?.contains("PreventUserIdleSystemSleep") == true)
    signal("riff:work:o")
    precondition(policy.active)
    signal("ff\n")
    precondition(!policy.active)
    policy.select(.always)
    signal("riff:work:on\nriff:work:off\n")
    precondition(policy.active)
    policy.release()
    precondition(!policy.active)
    let next = WakePolicy(prefs)
    precondition(next.active && next.mode == .always)
    next.select(.off)
    precondition(!next.active)
    print(
      "PASS idle assertion via pmset, automatic release, mode persistence, split frames, explicit off"
    )
  }
}
