import AVFoundation
import Foundation

// Feed synthetic speech through the application's actual converter and decoder.
// Never opens a capture device. Use a temporary bundle, or the one being shipped.
@main
struct SpeechTest {
  static func main() throws {
    let args = CommandLine.arguments
    let content = URL(fileURLWithPath: args[1]).appendingPathComponent("Contents")
    let audio = try AVAudioFile(forReading: URL(fileURLWithPath: args[2]))
    let stream = try TinyASR(contents: content, input: audio.processingFormat, language: args[3])
    let chunk = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: 2048)!
    var revisions = Set<String>()
    var first: Double?
    var peak = 0.0
    while audio.framePosition < audio.length {
      try audio.read(into: chunk)
      let copy = chunk.copy() as! AVAudioPCMBuffer
      peak = max(peak, try stream.append(copy))
      if !stream.transcript.isEmpty {
        revisions.insert(stream.transcript)
        first = first ?? Double(audio.framePosition) / audio.processingFormat.sampleRate
      }
    }
    // Feed the same stream a pause without invoking finish. The UI can only
    // auto-send after the decoder has committed a non-empty phrase.
    let silence = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: 2048)!
    silence.frameLength = 2048
    for channel in UnsafeMutableAudioBufferListPointer(silence.mutableAudioBufferList) {
      memset(channel.mData!, 0, Int(channel.mDataByteSize))
    }
    let before = stream.seconds
    while stream.seconds - before < 4 {
      _ = try stream.append(silence)
    }
    precondition(stream.settled == (args[4] != "-"))
    let final = try stream.finish()
    print(
      args[3], "first", (first ?? 0) * 1000, "ms of audio ·", revisions.count, "updates ·", final)
    if args[4] == "-" {
      precondition(final.isEmpty && peak == 0)
    } else {
      precondition(revisions.count >= 2 && peak > 0.1)
      for word in args.dropFirst(4) { precondition(final.lowercased().contains(word), word) }
    }
    let cancelled = try TinyASR(contents: content, input: audio.processingFormat, language: args[3])
    cancelled.stop()
  }
}
