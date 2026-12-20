import AVFoundation
import AppKit

// The mic is started only from a foreground tap. Slots discard late recognition
// callbacks, including a permission dialog answered after a cancellation.
final class Dictation {
  typealias Update = (String, String, Double, Double, Bool) -> Void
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
    update("waiting", "", 0, 0, false)
    AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
      DispatchQueue.main.async {
        guard let self, self.current == slot else { return }
        guard granted else {
          self.complete(
            riffText(
              "Разреши Riff доступ к микрофону в настройках macOS",
              "Allow Riff to use the microphone in System Settings"))
          return
        }
        guard NSApp.isActive else {
          self.cancel()
          return
        }
        // The initial offline extraction and checksum verification must not block AppKit.
        DispatchQueue.global(qos: .userInitiated).async {
          let models = try? TinyASR.weights()
          DispatchQueue.main.async { [weak self] in
            guard let self, self.current == slot, self.onResult != nil else { return }
            guard NSApp.isActive else { self.cancel(); return }
            guard let models else {
              self.complete(riffText(
                "Не удалось подготовить TinyASR. Проверь установку Riff.",
                "Couldn’t prepare TinyASR. Check your Riff installation."))
              return
            }
            self.listen(language, slot, models)
          }
        }
      }
    }
  }

  private func listen(_ language: String, _ slot: UUID, _ models: URL) {
    let capture = AVAudioEngine()
    let input = capture.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.channelCount > 0, format.sampleRate > 0 else {
      complete(riffText("Не выбран микрофон", "No microphone selected"))
      return
    }
    let stream: TinyASR
    do { stream = try TinyASR(prepared: models, input: format, language: language) } catch {
      complete(
        riffText(
          "Не удалось запустить TinyASR. Проверь установку Riff.",
          "Couldn’t start TinyASR. Check your Riff installation."))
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
          self.complete(
            riffText(
              "TinyASR не успевает обработать звук. Попробуй ещё раз.",
              "TinyASR couldn’t process audio fast enough. Try again."))
        }
        return
      }
      queue.async {
        defer { capacity.signal() }
        guard let stream else { return }
        do {
          let level = try stream.append(copy)
          let words = stream.transcript
          let seconds = stream.seconds
          let settled = stream.settled
          DispatchQueue.main.async {
            guard let self, self.current == slot, !self.ending else { return }
            if seconds - self.lastUpdate >= 0.08 || words != self.latest {
              self.latest = words
              self.lastUpdate = seconds
              self.onUpdate?("listening", words, level, seconds, settled)
            }
          }
        } catch {
          DispatchQueue.main.async {
            guard let self, self.current == slot else { return }
            self.complete(
              riffText("TinyASR не смог обработать звук", "TinyASR couldn’t process the audio"))
          }
        }
      }
    }
    do {
      capture.prepare()
      try capture.start()
      started = ProcessInfo.processInfo.systemUptime
      lastUpdate = 0
      onUpdate?("listening", "", 0, 0, false)
      DispatchQueue.main.asyncAfter(deadline: .now() + 180) { [weak self] in
        if let self, self.current == slot { self.finish() }
      }
    } catch { complete(riffText("Не удалось включить микрофон", "Couldn’t start the microphone")) }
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
    onUpdate?("finishing", latest, 0, ProcessInfo.processInfo.systemUptime - started, false)
    audioQueue.async { [weak self] in
      let final = try? decoder.finish()
      DispatchQueue.main.async {
        guard let self, self.current == slot else { return }
        guard let final else {
          self.complete(riffText("TinyASR не ответил", "TinyASR didn’t respond"))
          return
        }
        self.latest = final
        self.complete(
          self.latest.isEmpty
            ? riffText(
              "Не слышно речи. Проверь выбранный микрофон.",
              "No speech detected. Check the selected microphone.") : "")
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
      guard let self, self.current == slot else { return }
      self.complete(riffText("TinyASR не ответил", "TinyASR didn’t respond"))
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
