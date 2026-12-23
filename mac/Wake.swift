import Foundation
import IOKit.pwr_mgt

// Only prevent idle system sleep. The display, screen lock, lid and explicit
// Sleep command retain their normal behaviour. The app owns the assertion.
final class WakePolicy {
  enum Mode: String { case always, agent, off }
  private let defaults: UserDefaults
  private let key = "riffWakeMode"
  private(set) var mode: Mode
  private(set) var busy = false
  private var assertion: IOPMAssertionID?
  var active: Bool { assertion != nil }
  var wanted: Bool { mode == .always || (mode == .agent && busy) }
  var changed: (() -> Void)?

  init(_ defaults: UserDefaults = .standard) {
    self.defaults = defaults
    mode = Mode(rawValue: defaults.string(forKey: key) ?? "") ?? .off
    apply()
  }

  func select(_ value: Mode) {
    mode = value
    defaults.set(mode.rawValue, forKey: key)
    apply()
  }

  func work(_ value: Bool) {
    guard busy != value else { return }
    busy = value
    if mode == .agent { apply() }
  }

  private func apply() {
    if wanted && !active {
      var id: IOPMAssertionID = 0
      if IOPMAssertionCreateWithName(
        kIOPMAssertPreventUserIdleSystemSleep as CFString,
        IOPMAssertionLevel(kIOPMAssertionLevelOn), "Riff · Keep Mac awake" as CFString, &id)
        == kIOReturnSuccess
      {
        assertion = id
      }
    } else if !wanted {
      release()
    }
    changed?()
  }
  func release() {
    if let id = assertion, IOPMAssertionRelease(id) == kIOReturnSuccess { assertion = nil }
  }
  deinit { release() }
}

// The bundled host owns all local chat workers. Consume only transition
// records from its private diagnostics pipe. No WebKit timers or network polls.
final class WorkSignals {
  var lanChanged: (() -> Void)?
  private var line = Data()
  private var overflow = false
  func read(_ bytes: Data, notify: (Bool) -> Void) {
    for byte in bytes {
      if byte == 10 {
        if !overflow {
          if line.elementsEqual("riff:work:on".utf8) { notify(true) }
          if line.elementsEqual("riff:work:off".utf8) { notify(false) }
          if line.elementsEqual("riff:lan".utf8) { lanChanged?() }
        }
        line.removeAll(keepingCapacity: true)
        overflow = false
      } else if line.count < 24 {
        line.append(byte)
      } else {
        overflow = true
      }
    }
  }
}
