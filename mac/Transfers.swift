import Foundation

// Only the app's own, random temporary directory is writable by the bridge.
// Choosing a final destination always goes through an OS picker.
final class Transfers {
  struct File {
    let url: URL
    let size: Int
    let mime: String
    var written: Int
    func remove() { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
  }
  private var active = [String: File]()
  private let lock = NSLock()
  enum Failure: Error { case invalid }
  private let base = FileManager.default.temporaryDirectory.appendingPathComponent(
    "Cove-Exports", isDirectory: true)
  init() {
    let fm = FileManager.default
    try? fm.createDirectory(
      at: base, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let old =
      (try? fm.contentsOfDirectory(at: base, includingPropertiesForKeys: [.creationDateKey])) ?? []
    for url in old where UUID(uuidString: url.lastPathComponent) != nil {
      if let date = try? url.resourceValues(forKeys: [.creationDateKey]).creationDate,
        date.timeIntervalSinceNow < -86400
      {
        try? fm.removeItem(at: url)
      }
    }
  }
  func receive(_ request: [String: Any]) throws -> File? {
    lock.lock()
    defer { lock.unlock() }
    guard let key = request["key"] as? String, key.utf8.count == 24,
      let op = request["op"] as? String
    else { throw Failure.invalid }
    if op == "file_begin" {
      guard active[key] == nil, active.count < 6, let name = request["name"] as? String,
        name.utf8.count <= 224, !name.isEmpty, !name.hasPrefix("."),
        name.rangeOfCharacter(from: CharacterSet(charactersIn: "/:\\").union(.controlCharacters))
          == nil,
        let size = request["size"] as? Int, (0...134_217_728).contains(size),
        let mime = request["mime"] as? String
      else { throw Failure.invalid }
      let folder = base.appendingPathComponent(UUID().uuidString, isDirectory: true)
      try FileManager.default.createDirectory(
        at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
      let url = folder.appendingPathComponent(name)
      guard
        FileManager.default.createFile(
          atPath: url.path, contents: Data(), attributes: [.posixPermissions: 0o600])
      else { throw Failure.invalid }
      active[key] = File(url: url, size: size, mime: mime, written: 0)
      return nil
    }
    guard var f = active.removeValue(forKey: key) else { throw Failure.invalid }
    if op == "file_abort" {
      f.remove()
      return nil
    }
    if op == "file_append" {
      do {
        guard let offset = request["offset"] as? Int, offset == f.written,
          let body = request["body"] as? String, let data = Data(base64Encoded: body),
          !data.isEmpty, data.count <= 262144, offset + data.count <= f.size
        else { throw Failure.invalid }
        let handle = try FileHandle(forWritingTo: f.url)
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(offset))
        try handle.write(contentsOf: data)
        f.written += data.count
        active[key] = f
        return nil
      } catch {
        f.remove()
        throw error
      }
    }
    guard (op == "file_open" || op == "file_save") && f.written == f.size else {
      f.remove()
      throw Failure.invalid
    }
    return f
  }
}
