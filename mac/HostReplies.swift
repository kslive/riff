import Darwin
import Foundation

// One reader per local host, used exclusively on Workspace.controlQueue.
// A persistent pipe sends one JSON line per reply, not one full buffer.
final class HostReplies {
  enum Failure: Error { case timeout, closed, invalid }
  private let file: FileHandle
  private var buffer = Data()
  private var outstanding = false
  private var uptime: TimeInterval { ProcessInfo.processInfo.systemUptime }

  init(_ file: FileHandle) { self.file = file }

  private func line(until deadline: TimeInterval) throws -> Data {
    // Includes bootstrap metadata as well as short invite/maintenance responses.
    let limit = 1_000_000
    var bytes = [UInt8](repeating: 0, count: 8192)
    while true {
      if let newline = buffer.firstIndex(of: 10) {
        let data = Data(buffer[..<newline])
        buffer.removeSubrange(...newline)
        guard data.count <= limit else { throw Failure.invalid }
        return data
      }
      guard buffer.count <= limit else { throw Failure.invalid }
      let remaining = deadline - uptime
      guard remaining > 0 else { throw Failure.timeout }
      var descriptor = pollfd(fd: file.fileDescriptor, events: Int16(POLLIN), revents: 0)
      let ready = poll(&descriptor, 1, Int32(ceil(remaining * 1000)))
      if ready < 0 && errno == EINTR { continue }
      guard ready != 0 else { throw Failure.timeout }
      guard ready > 0 else { throw Failure.closed }
      // Foundation's read(upToCount:) may wait for all the requested bytes on macOS.
      let count = Darwin.read(descriptor.fd, &bytes, bytes.count)
      if count < 0 && (errno == EINTR || errno == EAGAIN) { continue }
      guard count > 0 else { throw Failure.closed }
      buffer.append(contentsOf: bytes.prefix(count))
    }
  }

  func initialCodes(count: Int = 2) throws -> [String] {
    guard count == 1 || count == 2 else { throw Failure.invalid }
    let deadline = uptime + 15
    return try (0..<count).map { _ in
      let data = try line(until: deadline)
      guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
        let code = result["code"] as? String
      else { throw Failure.invalid }
      return code
    }
  }

  func request(_ command: String, on pipe: FileHandle, timeout: TimeInterval = 4) throws -> [String:
    Any]
  {
    let deadline = uptime + timeout
    // A reply that arrives after its caller timed out belongs to that caller.
    // Drain it before issuing another command, even when both were invitations.
    if outstanding {
      _ = try line(until: deadline)
      outstanding = false
    }
    try pipe.write(contentsOf: Data((command + "\n").utf8))
    outstanding = true
    let bytes = try line(until: deadline)
    outstanding = false
    guard let result = try JSONSerialization.jsonObject(with: bytes) as? [String: Any] else {
      throw Failure.invalid
    }
    return result
  }
}
