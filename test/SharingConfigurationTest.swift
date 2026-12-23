// No keychain access. Link with the same native bridge as the Mac app.
import Foundation

@main
struct SharingConfigurationTest {
  static func main() throws {
    let legacy = #"{"address":"10.42.7.11:43210","project":"/tmp/test","name":"Test host","primary":true,"agents":true,"devices":false}"#
    var config = try JSONDecoder().decode(Sharing.self, from: Data(legacy.utf8))
    let original = config.scope
    precondition(config.followLAN == "auto")
    let next = ["address": "10.42.7.22:43210", "interface": "en0"]
    precondition(config.updateLAN(next))
    precondition(config.followLAN == "en0" && config.scope == original)
    precondition(!config.updateLAN(next))
    precondition(!config.updateLAN(["address": NSNull(), "interface": "en0"]))
    precondition(!config.updateLAN(["address": "10.1.0.1:43210", "interface": "en1"]))
    precondition(!config.updateLAN(["address": "127.0.0.1:53666", "interface": "en0"]))
    precondition(config.address == "10.42.7.22:43210")
    let saved = try JSONEncoder().encode(config)
    var restored = try JSONDecoder().decode(Sharing.self, from: saved)
    precondition(restored.followLAN == "en0" && restored.scope == original)
    precondition(restored.updateLAN(["address": "10.1.0.1:43210", "interface": "en0"]))
    precondition(restored.scope == original)
    for address in ["0.0.0.0:0", "127.0.0.1:0", "[::1]:8000", "100.64.10.2:0", "192.0.2.1:0", "172.32.0.1:0", "10.1.3:0"] {
      restored.address = address
      precondition(restored.followLAN == nil && !restored.updateLAN(next))
    }
    restored.address = "172.31.0.1:0"
    precondition(restored.followLAN == "en0")
    restored.lanInterface = "fixed"
    precondition(restored.followLAN == nil && !restored.updateLAN(next))
    print("PASS old settings, same vault scope, same interface, offline, fixed and local addresses")
  }
}
