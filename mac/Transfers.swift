import Foundation

#if os(macOS)
  import CoreGraphics
  import ImageIO
#endif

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
    "Riff-Exports", isDirectory: true)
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
  #if os(macOS)
    // Rasterize one page of a completed transfer. Pages and document links
    // never run as active content in the WebView, and no path crosses the bridge.
    func page(_ request: [String: Any]) throws -> [String: Any] {
      guard let key = request["key"] as? String, let number = request["page"] as? Int, number > 0
      else { throw Failure.invalid }
      lock.lock()
      let file = active[key]
      lock.unlock()
      guard let file, file.mime == "application/pdf", file.written == file.size,
        file.url.pathExtension.lowercased() == "pdf",
        let pdf = CGPDFDocument(file.url as CFURL), pdf.isUnlocked,
        number <= pdf.numberOfPages, let page = pdf.page(at: number)
      else { throw Failure.invalid }
      let box = page.getBoxRect(.cropBox)
      guard box.width.isFinite, box.height.isFinite, box.width > 0, box.height > 0 else {
        throw Failure.invalid
      }
      let rotated = page.rotationAngle % 180 != 0
      let scale = min(4, 2000 / max(box.width, box.height))
      let width = max(1, Int(((rotated ? box.height : box.width) * scale).rounded()))
      let height = max(1, Int(((rotated ? box.width : box.height) * scale).rounded()))
      guard
        let context = CGContext(
          data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
      else { throw Failure.invalid }
      let rect = CGRect(x: 0, y: 0, width: width, height: height)
      context.setFillColor(gray: 1, alpha: 1)
      context.fill(rect)
      context.concatenate(
        page.getDrawingTransform(.cropBox, rect: rect, rotate: 0, preserveAspectRatio: true))
      context.drawPDFPage(page)
      let data = NSMutableData()
      guard let image = context.makeImage(),
        let dest = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil)
      else { throw Failure.invalid }
      CGImageDestinationAddImage(
        dest, image, [kCGImageDestinationLossyCompressionQuality: 0.91] as CFDictionary)
      guard CGImageDestinationFinalize(dest) else { throw Failure.invalid }
      return [
        "pages": pdf.numberOfPages, "page": number, "jpg": (data as Data).base64EncodedString(),
      ]
    }
  #endif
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
