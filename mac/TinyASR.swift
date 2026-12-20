import AVFoundation
import CryptoKit
import Foundation

// One local decoder per recording. No audio files, listening sockets or network fallback.
// Only stop() may run concurrently with the serial audio queue.
final class TinyASR {
  enum Failure: Error { case unreadable, invalidAudio, timedOut }
  private let process = Process()
  private let writer: FileHandle
  private let reader: FileHandle
  private let converter: AVAudioConverter
  private let format: AVAudioFormat
  private var committed = ""
  private var preroll = [Int16]()
  private var hasSignal = false
  private var provisional = ""
  private(set) var seconds = 0.0
  var settled: Bool { !committed.isEmpty && provisional.isEmpty }
  var transcript: String {
    [committed, provisional].filter { !$0.isEmpty }.joined(separator: " ")
  }
  private struct Word: Decodable {
    let text: String
    let join: Bool?
  }
  private struct Event: Decodable {
    let type: String
    let words, open, tail: [Word]?
  }
  // A full release already ships these weights inside its signed offline Android
  // update. Keep one copy in the download. Mac-only builds carry loose weights.
  static func weights(
    contents: URL = Bundle.main.bundleURL.appendingPathComponent("Contents")
  ) throws -> URL {
    let resources = contents.appendingPathComponent("Resources")
    let archive = resources.appendingPathComponent("Releases/Cove-arm64.apk")
    let fm = FileManager.default
    let models = [
      ("en-ru-uk.tzf", "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69"),
      ("silero_vad.onnx", "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31"),
    ]
    let loose = resources.appendingPathComponent("TinyASR")
    if !fm.fileExists(atPath: archive.path) { return loose }
    let dir = try fm.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("app.cove.workspace/TinyASR")
    try fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    for (name, hash) in models {
      let dest = dir.appendingPathComponent(name)
      func matches(_ url: URL) -> Bool {
        guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else { return false }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() == hash
      }
      if matches(dest) { continue }
      let temp = dir.appendingPathComponent(UUID().uuidString)
      defer { try? fm.removeItem(at: temp) }
      guard fm.createFile(atPath: temp.path, contents: nil, attributes: [.posixPermissions: 0o600])
      else { throw Failure.unreadable }
      let output = try FileHandle(forWritingTo: temp)
      defer { try? output.close() }
      let unzip = Process()
      unzip.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
      unzip.arguments = ["-p", archive.path, "assets/TinyASR/" + name]
      unzip.environment = [:]
      unzip.standardOutput = output
      unzip.standardError = FileHandle.nullDevice
      try unzip.run()
      unzip.waitUntilExit()
      guard unzip.terminationStatus == 0, matches(temp),
        Darwin.rename(temp.path, dest.path) == 0
      else { throw Failure.unreadable }
    }
    return dir
  }

  init(
    contents: URL = Bundle.main.bundleURL.appendingPathComponent("Contents"),
    prepared: URL? = nil,
    input: AVAudioFormat, language: String
  ) throws {
    guard
      let target = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: 16_000,
        channels: 1, interleaved: false),
      let codec = AVAudioConverter(from: input, to: target)
    else { throw Failure.invalidAudio }
    format = target
    converter = codec
    let assets = try prepared ?? Self.weights(contents: contents)
    let language = String(language.prefix(2))
    let selected = ["ru", "en"].contains(language) ? language : "auto"
    let primary = String((Locale.preferredLanguages.first ?? "ru").prefix(2))
    let initial =
      selected == "auto" ? (["en", "ru"].contains(primary) ? primary : "ru") : selected
    process.executableURL = contents.appendingPathComponent("Helpers/cove-tinyasr")
    process.arguments = [
      "--model", assets.appendingPathComponent("en-ru-uk.tzf").path,
      "--vad", assets.appendingPathComponent("silero_vad.onnx").path,
      "--language", selected, "--beam", "1", "--stream", "--start-language", initial,
    ]
    let feed = Pipe()
    let results = Pipe()
    writer = feed.fileHandleForWriting
    reader = results.fileHandleForReading
    process.standardInput = feed
    process.standardOutput = results
    process.standardError = FileHandle.nullDevice
    process.environment = [:]
    guard fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1) != -1 else { throw Failure.unreadable }
    try process.run()
  }

  func stop() { if process.isRunning { process.terminate() } }
  deinit { stop() }

  private func exchange(_ samples: UnsafeBufferPointer<Int16>) throws {
    guard !samples.isEmpty, samples.count <= 5120, process.isRunning else {
      throw Failure.invalidAudio
    }
    var size = UInt32(samples.count).littleEndian
    var frame = Data(bytes: &size, count: 4)
    if let base = samples.baseAddress {
      frame.append(UnsafeBufferPointer(start: base, count: samples.count))
    }
    try writer.write(contentsOf: frame)
    var data = Data()
    let deadline = ProcessInfo.processInfo.systemUptime + 6
    // Exactly one JSON line per submitted frame, with at most one frame outstanding.
    while data.last != 10 {
      if ProcessInfo.processInfo.systemUptime >= deadline { throw Failure.timedOut }
      var desc = pollfd(fd: reader.fileDescriptor, events: Int16(POLLIN), revents: 0)
      let ready = poll(&desc, 1, 150)
      if ready == 0 || (ready < 0 && errno == EINTR) { continue }
      guard ready > 0 else { throw Failure.unreadable }
      // NSFileHandle.read(upToCount:) on macOS waits to fill the whole buffer on pipes.
      var bytes = [UInt8](repeating: 0, count: 8192)
      let count = Darwin.read(reader.fileDescriptor, &bytes, 8192)
      if count < 0 && errno == EINTR { continue }
      guard count > 0, data.count + count <= 512 * 1024 else { throw Failure.unreadable }
      data.append(contentsOf: bytes.prefix(count))
    }
    let events = try JSONDecoder().decode([Event].self, from: data)
    func join(_ words: [Word]) -> String {
      var text = ""
      for word in words {
        if !text.isEmpty && word.join != true { text.append(" ") }
        text.append(word.text)
      }
      return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    for event in events {
      switch event.type {
      case "commit":
        let phrase = join(event.words ?? [])
        if !phrase.isEmpty {
          committed = [committed, phrase].filter { !$0.isEmpty }.joined(separator: " ")
        }
        provisional = ""
      case "partial": provisional = join((event.open ?? []) + (event.tail ?? []))
      default: break
      }
    }
  }

  // Convert all hardware rates and channel counts to mono 16 kHz PCM. The caller
  // receives the actual mic level, independent of how often the text changes.
  func append(_ buffer: AVAudioPCMBuffer) throws -> Double {
    let capacity = AVAudioFrameCount(
      ceil(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate) + 256)
    guard let dest = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else {
      throw Failure.invalidAudio
    }
    var used = false
    var error: NSError?
    let status = converter.convert(to: dest, error: &error) { _, flag in
      if used {
        flag.pointee = .noDataNow
        return nil
      }
      flag.pointee = .haveData
      used = true
      return buffer
    }
    guard status != .error, let channel = dest.int16ChannelData?[0] else {
      throw Failure.invalidAudio
    }
    let count = Int(dest.frameLength)
    if count == 0 { return 0 }
    seconds += Double(count) / 16000
    var energy = 0.0
    for i in 0..<count {
      let n = Double(channel[i]) / 32768
      energy += n * n
    }
    // Bound the initial silence seen by automatic language detection.
    if !hasSignal {
      let samples = UnsafeBufferPointer(start: channel, count: count)
      guard samples.contains(where: { abs(Int($0)) > 32 }) else {
        preroll.append(contentsOf: samples)
        if preroll.count > 1600 { preroll.removeFirst(preroll.count - 1600) }
        return 0
      }
      hasSignal = true
      if !preroll.isEmpty {
        try preroll.withUnsafeBufferPointer { try exchange($0) }
        preroll.removeAll()
      }
    }
    for i in stride(from: 0, to: count, by: 5120) {
      try exchange(UnsafeBufferPointer(start: channel + i, count: min(5120, count - i)))
    }
    return min(1, pow(energy / Double(count), 0.3) * 2.5)
  }

  func finish() throws -> String {
    defer { stop() }
    if !hasSignal { return "" }
    // A real pause allows the decoder to commit the last word even when the user
    // presses Done in the middle of a syllable. No artificial silence is persisted.
    let silence = [Int16](repeating: 0, count: 5120)
    for _ in 0..<4 { try silence.withUnsafeBufferPointer { try exchange($0) } }
    return transcript
  }
}
