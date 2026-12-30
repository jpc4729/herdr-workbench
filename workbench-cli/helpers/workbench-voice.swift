// Turns speech into text on this Mac, for the Voice card. workbench-voice.py builds and starts it:
//   workbench-voice FOLDER LANGUAGE [AUDIO PASTEBOARD]
// It writes what it hears to FOLDER/live.json. The card answers with empty files in FOLDER:
//   stop     the user finished. The text goes on the clipboard, and the state is "paste".
//   cancel   the card closed. The clipboard stays as it is, or gets back what it had.
//   pasted   the terminal has the text. The clipboard gets back what it had.
//   keep     the text stays on the clipboard, because no terminal took it.
// No sound and no text goes to a server or stays on the disk. AUDIO is a file in place of the microphone, for the tests.
import AppKit
import AVFoundation
import Speech

let longest = 300.0 // seconds of one recording
let tail = 0.3 // the end of the last word comes after the key goes up
let answer = 5.0 // seconds that the card has to paste

struct Live: Codable {
  var state = "starting"
  var text = ""
  var level: Float = 0
  var language = ""
  var languages: [String] = []
  var error = ""
}

struct Failure: LocalizedError {
  let errorDescription: String?
  init(_ text: String) { errorDescription = text }
}

/// What the card shows. The microphone, the recognizer and the main task all change it.
final class Board: @unchecked Sendable {
  private let folder: URL, lock = NSLock()
  private var live = Live()
  init(_ folder: URL) { self.folder = folder }

  @discardableResult func change(_ edit: (inout Live) -> Void) -> Live {
    lock.lock()
    defer { lock.unlock() }
    edit(&live)
    // If the folder is gone, so is the card.
    if let data = try? JSONEncoder().encode(live) { try? data.write(to: folder.appendingPathComponent("live.json"), options: .atomic) }
    return live
  }

  func has(_ name: String) -> Bool { FileManager.default.fileExists(atPath: folder.appendingPathComponent(name).path) }
  /// The card closed, or workbench-voice.py ended.
  var dropped: Bool { has("cancel") || !has("live.json") || getppid() == 1 }
}

func nap(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

func loudness(_ buffer: AVAudioPCMBuffer) -> Float {
  guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
  var sum: Float = 0
  for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
  // From -50 dB, a quiet room, to -10 dB, a loud voice.
  let decibels = 10 * log10(max(sum / Float(buffer.frameLength), 1e-9))
  return min(1, max(0, (decibels + 50) / 40))
}

/// The languages of the user in System Settings that macOS can recognize, each one once.
func languages() async -> [Locale] {
  var found: [Locale] = []
  // For a region without a model, such as Uruguay, supportedLocale(equivalentTo:) gives another one in each process.
  let models = await SpeechTranscriber.supportedLocales.sorted { $0.identifier(.bcp47) < $1.identifier(.bcp47) }
  for name in Locale.preferredLanguages {
    let mine = Locale(identifier: name), code = mine.language.languageCode
    let same = models.filter { $0.language.languageCode == code }
    if same.isEmpty || found.contains(where: { $0.language.languageCode == code }) { continue }
    // Spanish outside Spain is nearer to that of the United States.
    let usual = code == .spanish ? "US" : Locale(identifier: Locale.Language(languageCode: code, script: mine.language.script).maximalIdentifier).region
    found.append(same.first { $0.region == mine.region } ?? same.first { $0.region == usual } ?? same[0])
  }
  return found.isEmpty ? [Locale(identifier: "en-US")] : found
}

/// Get the model of a language ready. macOS downloads one that is not there.
func prepare(_ transcriber: SpeechTranscriber, _ locale: Locale, _ board: Board) async throws {
  let name = locale.identifier(.bcp47), reserved = await AssetInventory.reservedLocales
  if !reserved.contains(where: { $0.identifier(.bcp47) == name }) {
    if reserved.count >= AssetInventory.maximumReservedLocales, let old = reserved.first { _ = await AssetInventory.release(reservedLocale: old) }
    _ = try await AssetInventory.reserve(locale: locale)
  }
  guard await AssetInventory.status(forModules: [transcriber]) != .installed else { return }
  board.change { $0.state = "downloading" }
  try await AssetInventory.assetInstallationRequest(supporting: [transcriber])?.downloadAndInstall()
}

func listen(_ board: Board, language: String, audio: String?) async throws -> String {
  guard SpeechTranscriber.isAvailable else { throw Failure("This Mac cannot turn speech into text.") }
  let all = await languages(), locale = all.first { $0.language.languageCode == Locale(identifier: language).language.languageCode } ?? all[0]
  board.change {
    $0.language = locale.identifier(.bcp47)
    $0.languages = all.map { $0.identifier(.bcp47) }
  }
  if board.dropped { return "" }
  let access = audio == nil ? await AVCaptureDevice.requestAccess(for: .audio) : true
  guard access else { throw Failure("Herdr cannot use the microphone. Allow it in System Settings > Privacy & Security > Microphone.") }
  let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
  try await prepare(transcriber, locale, board)
  guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { throw Failure("macOS has no speech model for this language.") }

  // The user can close the card or release the key during a download. Then the microphone stays off.
  if board.dropped || audio == nil && board.has("stop") { return "" }
  let converter = AnalyzerInputConverter(analyzerFormat: format), (inputs, feed) = AsyncStream.makeStream(of: AnalyzerInput.self)
  func hear(_ buffer: AVAudioPCMBuffer) {
    for input in (try? converter.convert(buffer, at: nil)) ?? [] { feed.yield(input) }
  }
  let words = Task {
    var sure = "", last = ""
    for try await result in transcriber.results {
      let text = String(result.text.characters)
      if result.isFinal { sure += text }
      last = result.isFinal ? sure : sure + text
      let now = last
      board.change { $0.text = now }
    }
    return last
  }

  // The microphone goes first, so that no word is lost while the analyzer starts.
  let engine = AVAudioEngine(), analyzer = SpeechAnalyzer(modules: [transcriber])
  if audio == nil {
    let source = engine.inputNode.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0 else { throw Failure("This Mac has no microphone.") }
    try engine.inputNode.installAudioTap(onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate / 10), format: source) { sound, _ in
      let buffer = AVAudioPCMBuffer(copying: sound), level = loudness(buffer)
      hear(buffer)
      board.change { $0.level = level }
    }
    try engine.start()
  }
  board.change { $0.state = "listening" }
  try await analyzer.start(inputSequence: inputs)
  if let audio {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: audio))
    while file.framePosition < file.length, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) {
      try file.read(into: buffer)
      hear(buffer)
    }
  }

  let end = Date().addingTimeInterval(longest)
  // An engine stops by itself when the microphone changes. The words so far stay.
  while !board.dropped, !board.has("stop"), Date() < end, audio != nil || engine.isRunning { await nap(0.03) }
  if board.dropped {
    engine.stop()
    await analyzer.cancelAndFinishNow()
    return ""
  }
  board.change { ($0.state, $0.level) = ("finishing", 0) }
  if audio == nil {
    await nap(tail)
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
  }
  for input in (try? converter.flush()) ?? [] { feed.yield(input) }
  feed.finish()
  try await analyzer.finalizeAndFinishThroughEndOfInput()
  return try await words.value.split(whereSeparator: \.isWhitespace).joined(separator: " ")
}

/// Lend the clipboard to the text, because that is what a terminal pastes. All that it had comes back, also a picture.
func give(_ text: String, _ board: Board, _ pasteboard: NSPasteboard) async {
  let had = (pasteboard.pasteboardItems ?? []).map { item in
    let copy = NSPasteboardItem()
    for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
    return copy
  }
  let item = NSPasteboardItem()
  item.setString(text + " ", forType: .string) // the next words go after a space
  item.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType")) // for clipboard histories
  pasteboard.clearContents()
  pasteboard.writeObjects([item])
  let ours = pasteboard.changeCount
  board.change { ($0.state, $0.text) = ("paste", text) }
  let end = Date().addingTimeInterval(answer)
  while !board.has("pasted"), !board.has("keep"), !board.dropped, Date() < end { await nap(0.02) }
  if board.has("keep") { return }
  if !board.has("pasted") { await nap(0.3) } // the card closed, maybe while the terminal reads the text
  guard pasteboard.changeCount == ours else { return }
  pasteboard.clearContents()
  if !had.isEmpty { pasteboard.writeObjects(had) }
}

@main struct Voice {
  static func main() async {
    let arguments = CommandLine.arguments
    guard arguments.count == 3 || arguments.count == 5 else {
      FileHandle.standardError.write(Data("usage: workbench-voice FOLDER LANGUAGE [AUDIO PASTEBOARD]\n".utf8))
      exit(2)
    }
    let board = Board(URL(fileURLWithPath: arguments[1], isDirectory: true)), test = arguments.count == 5
    do {
      let text = try await listen(board, language: arguments[2], audio: test ? arguments[3] : nil)
      if !text.isEmpty, !board.dropped { await give(text, board, test ? NSPasteboard(name: .init(arguments[4])) : .general) }
      board.change { $0.state = "done" }
    } catch {
      board.change { ($0.state, $0.error) = ("failed", error.localizedDescription) }
    }
  }
}
