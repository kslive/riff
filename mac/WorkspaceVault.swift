import CryptoKit
import Foundation
import Security

struct Sharing: Codable {
  var address: String
  let project: String
  let name: String
  let primary: Bool
  let agents: Bool
  let devices: Bool
  // Absent in older workspaces. Transport choices must not change the
  // workspace directory or its key when the DHCP lease changes.
  var lanInterface: String? = nil

  private static func privateLAN(_ address: String) -> Bool {
    let parts = address.split(separator: ":", omittingEmptySubsequences: false)
    guard parts.count == 2, UInt16(parts[1]) != nil else { return false }
    let octets = parts[0].split(separator: ".", omittingEmptySubsequences: false)
    guard octets.count == 4 else { return false }
    let ip = octets.compactMap { UInt8($0) }
    guard ip.count == 4 else { return false }
    return ip[0] == 10 || (ip[0] == 172 && (16...31).contains(ip[1]))
      || (ip[0] == 192 && ip[1] == 168)
  }

  var followLAN: String? {
    guard lanInterface != "fixed", Self.privateLAN(address) else { return nil }
    return lanInterface ?? "auto"
  }

  mutating func updateLAN(_ reply: [String: Any]) -> Bool {
    guard let selected = followLAN, let current = reply["address"] as? String,
      Self.privateLAN(current), !current.hasSuffix(":0"),
      let interface = reply["interface"] as? String,
      selected == "auto" || selected == interface,
      interface == "fixed" || interface.range(of: #"^en[0-9]{1,10}$"#, options: .regularExpression) != nil,
      current != address || interface != lanInterface
    else { return false }
    address = current
    lanInterface = interface
    return true
  }

  var scope: String {
    let binding = Data("\(project)\0\(primary)\0\(agents)\0\(devices)".utf8)
    return SHA256.hash(data: binding).prefix(16).map { String(format: "%02x", $0) }.joined()
  }
}

// One device-specific Keychain item. Paired clients and the last sharing
// configuration stay in an encrypted file, separate from the page data store.
final class WorkspaceVault {
  enum Failure: Error { case keychain, damaged }
  private struct Saved: Codable {
    let clients: Data
    let resume: Sharing?
  }
  let root = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
    "Library/Application Support/Cove", isDirectory: true)
  private var file: URL { root.appendingPathComponent("workspace.sealed") }
  private var master: SymmetricKey?
  private var blocked = false
  private func key() throws -> SymmetricKey {
    if let master { return master }
    let lookup: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "app.cove.workspace", kSecAttrAccount as String: "device-v1",
    ]
    var read = lookup
    read[kSecReturnData as String] = true
    read[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(read as CFDictionary, &item)
    if status == errSecSuccess, let stored = item as? Data, stored.count == 32 {
      let value = SymmetricKey(data: stored)
      master = value
      return value
    }
    guard status == errSecItemNotFound, !FileManager.default.fileExists(atPath: file.path) else {
      throw Failure.keychain
    }
    let value = SymmetricKey(size: .bits256)
    var record = lookup
    record[kSecValueData as String] = value.withUnsafeBytes { Data($0) }
    record[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    record[kSecAttrSynchronizable as String] = false
    guard SecItemAdd(record as CFDictionary, nil) == errSecSuccess else { throw Failure.keychain }
    master = value
    return value
  }
  func derive(_ host: Sharing) throws -> Data {
    let material = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: try key(), salt: Data("Cove host v1".utf8), info: Data(host.scope.utf8),
      outputByteCount: 32)
    return material.withUnsafeBytes { Data($0) }
  }
  func restore() throws -> Sharing? {
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    blocked = true
    let box = try AES.GCM.SealedBox(combined: Data(contentsOf: file))
    let raw = try AES.GCM.open(box, using: key())
    let state = try JSONDecoder().decode(Saved.self, from: raw)
    guard let json = String(data: state.clients, encoding: .utf8),
      json.withCString({ cove_load_native($0) })
    else { throw Failure.damaged }
    blocked = false
    return state.resume
  }
  func save(_ owner: String?, _ resume: Sharing?) throws {
    guard !blocked, let stored = cove_save_native() else { throw Failure.damaged }
    defer { cove_release(stored) }
    let raw = Data(String(cString: stored).utf8)
    guard let blob = try JSONSerialization.jsonObject(with: raw) as? [String: Any],
      let all = blob["clients"] as? [[String: Any]]
    else { throw Failure.damaged }
    let remote = all.filter { item in (item["host"] as? String) != owner }
    let data = try JSONSerialization.data(withJSONObject: ["v": 1, "clients": remote])
    let content = try JSONEncoder().encode(Saved(clients: data, resume: resume))
    guard let box = try AES.GCM.seal(content, using: key()).combined else { throw Failure.damaged }
    let fm = FileManager.default
    try fm.createDirectory(
      at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try box.write(to: file, options: .atomic)
    try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
  }
}
