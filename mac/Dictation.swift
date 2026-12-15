import AVFoundation
import AppKit

// The mic is started only from a foreground tap. Slots discard late recognition
// callbacks, including a permission dialog answered after a cancellation.
final class Dictation {
  typealias Update = (String, String, Double, Double) -> Void
  private var engine: AVAudioEngine?
  private var decoder: TinyASR?
  private var onResult: ((String, String) -> Void)?
  private var onUpdate: Update?
  private var current = UUID()
  private var latest = ""
  private var ending = false
  private var started = 0.0
  private var lastUpdate = 0.0

  func start(
    _ language: String, update: @escaping Update, reply: @escaping (String, String) -> Void
  ) {
    cancel()
    onResult = reply
    onUpdate = update
    let slot = current
    update("waiting", "", 0, 0)
    AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
      DispatchQueue.main.async {
        guard let self, self.current == slot else { return }
        guard granted else {
          self.complete("Разреши Riff доступ к микрофону в настройках macOS")
          return
        }
        guard NSApp.isActive else {
          self.cancel()
          return
        }
        self.listen(language, slot)
      }
    }
  }

  private func listen(_ language: String, _ slot: UUID) {
    let capture = AVAudioEngine()
    let input = capture.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.channelCount > 0, format.sampleRate > 0 else {
      complete("Не выбран микрофон")
      return
    }
    let stream: TinyASR
    do { stream = try TinyASR(input: format, language: language) } catch {
      complete("Не удалось запустить TinyASR. Проверь установку Riff.")
      return
    }
    decoder = stream
    self.engine = capture
    let queue = DispatchQueue(label: "app.cove.speech", qos: .userInitiated)
    audioQueue = queue
    let capacity = DispatchSemaphore(value: 36)
    input.installTap(onBus: 0, bufferSize: 2048, format: format) {
      [weak self, weak stream] buffer, _ in
      guard buffer.frameLength > 0 else { return }
      // Never retain audio from a recycled Core Audio buffer or block its callback.
      guard capacity.wait(timeout: .now()) == .success,
        let copy = buffer.copy() as? AVAudioPCMBuffer
      else {
        DispatchQueue.main.async {
          guard let self, self.current == slot else { return }
          self.complete("TinyASR не успевает обработать звук. Попробуй ещё раз.")
        }
        return
      }
      queue.async {
        defer { capacity.signal() }
        guard let stream else { return }
        do {
          let level = try stream.append(copy)
          let words = stream.transcript
          DispatchQueue.main.async {
            guard let self, self.current == slot, !self.ending else { return }
            let now = ProcessInfo.processInfo.systemUptime
            if now - self.lastUpdate >= 0.08 || words != self.latest {
              self.latest = words
              self.lastUpdate = now
              self.onUpdate?("listening", words, level, now - self.started)
            }
          }
        } catch {
          DispatchQueue.main.async {
            guard let self, self.current == slot else { return }
            self.complete("TinyASR не смог обработать звук")
          }
        }
      }
    }
    do {
      capture.prepare()
      try capture.start()
      started = ProcessInfo.processInfo.systemUptime
      onUpdate?("listening", "", 0, 0)
      DispatchQueue.main.asyncAfter(deadline: .now() + 180) { [weak self] in
        if let self, self.current == slot { self.finish() }
      }
    } catch { complete("Не удалось включить микрофон") }
  }

  private var audioQueue: DispatchQueue?
  private func endAudio() {
    guard let engine else { return }
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    self.engine = nil
  }
  func pauseIfRecording() { if engine != nil { finish() } }
  func finish() {
    guard !ending else { return }
    guard let decoder, let audioQueue, engine != nil else {
      cancel()
      return
    }
    ending = true
    endAudio()
    let slot = current
    onUpdate?("finishing", latest, 0, ProcessInfo.processInfo.systemUptime - started)
    audioQueue.async { [weak self] in
      let final = try? decoder.finish()
      DispatchQueue.main.async {
        guard let self, self.current == slot else { return }
        if let final, !final.isEmpty { self.latest = final }
        self.complete(self.latest.isEmpty ? "Не слышно речи. Проверь выбранный микрофон." : "")
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
      guard let self, self.current == slot else { return }
      self.complete(self.latest.isEmpty ? "TinyASR не ответил" : "")
    }
  }
  func cancel() {
    latest = ""
    complete()
  }
  private func complete(_ message: String = "") {
    current = UUID()
    endAudio()
    decoder?.stop()
    decoder = nil
    audioQueue = nil
    let handler = onResult
    let text = latest
    latest = ""
    onUpdate = nil
    onResult = nil
    ending = false
    handler?(text, message)
  }
}
