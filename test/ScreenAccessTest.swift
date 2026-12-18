// swiftc mac/Language.swift mac/Surfaces.swift test/ScreenAccessTest.swift -o out/test-screen-access
import Foundation

@main struct ScreenAccessTest {
  @MainActor static func main() {
    var granted = false
    var prompts = 0
    var settings = 0
    var finish: (@MainActor () -> Void)?
    let access = ScreenAccess(
      preflight: { granted },
      request: { done in prompts += 1; finish = done },
      settings: { settings += 1; return true })
    for _ in 0..<4 { precondition(access.status() == "notGranted") }
    precondition(prompts == 0 && settings == 0)
    precondition(access.status(ask: true) == "requesting")
    precondition(access.status(ask: true) == "requesting")
    precondition(access.status() == "requesting")
    precondition(prompts == 1 && settings == 0)
    finish?()
    precondition(access.status() == "needsSettings" && settings == 0)
    precondition(access.status(ask: true) == "settingsOpened")
    precondition(access.status(ask: true) == "settingsOpened")
    precondition(prompts == 1 && settings == 1)
    granted = true
    precondition(access.status() == "granted" && access.status(ask: true) == "granted")
    precondition(prompts == 1 && settings == 1)
    granted = false
    precondition(access.status() == "notGranted")
    precondition(access.status(ask: true) == "requesting")
    precondition(prompts == 2 && settings == 1)
    print("PASS silent checks, single request, denial, settings, grant and revocation")
  }
}
