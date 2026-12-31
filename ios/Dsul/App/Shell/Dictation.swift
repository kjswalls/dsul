import AVFoundation
import DsulCore
import Speech
import Synchronization
import SwiftUI

/// Ask's mic (Kirby, 2026-12-16: "the Ask input on mobile has a mic
/// button"). Apple's speech recognizer, kept on the phone where the phone can
/// do it, writes what it hears into the field after whatever was typed. It
/// listens through pauses until it is told to stop (Kirby, 2026-12-31), so a
/// recognizer run that ends by itself is followed by another. `stop` keeps
/// the words, `discard` puts back what was typed, `cancel` drops only what is
/// still on its way. The microphone is also closed after a minute of nothing,
/// when a call takes it, and when the app or the field goes away. The web's
/// twin is hooks/use-dictation.ts.
@Observable @MainActor
final class Dictation {
    private enum Phase { case idle, listening, finishing }

    private var phase = Phase.idle
    /// What was typed before, and what was heard after it.
    private(set) var base = ""
    private(set) var heard = ""
    /// The microphone or the recognizer was refused in Settings.
    var refused = false

    var listening: Bool { phase == .listening }

    /// The bars' heights, written by the audio thread (VoiceField.swift).
    @ObservationIgnored let feed = VoiceFeed()

    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var text: Binding<String>?
    @ObservationIgnored private var written = ""
    @ObservationIgnored private var phrases = HeardPhrases()
    @ObservationIgnored private var quiet: Task<Void, Never>?
    @ObservationIgnored private var interruptions: Task<Void, Never>?
    /// The recognizer run whose answers count; a late one from an older run is dropped.
    @ObservationIgnored private var run = 0
    @ObservationIgnored private var runStarted = Date.distantPast
    @ObservationIgnored private var emptyRuns = 0

    /// Nothing heard for this long: it stops by itself, the words kept.
    private static let quietLimit: Duration = .seconds(60)
    /// Runs in a row that may end at once with nothing before it gives up.
    private static let maxEmptyRuns = 3

    func start(into text: Binding<String>) {
        guard phase != .listening else { return }
        finish()
        self.text = text
        base = text.wrappedValue
        written = base
        heard = ""
        phrases = HeardPhrases()
        emptyRuns = 0
        feed.reset()
        phase = .listening
        run += 1
        let started = run
        Task {
            let allowed = await Self.allowed()
            // Stopped, or started again, while iOS was asking.
            guard run == started, phase == .listening else { return }
            guard allowed else {
                refused = true
                return finish()
            }
            do { try begin() } catch { finish() }
        }
    }

    /// Ends the audio and keeps the words; the recognizer's last result still
    /// lands, unless the field was edited meanwhile.
    func stop() {
        guard phase == .listening else { return }
        quiet?.cancel()
        guard task != nil else { return finish() }
        phase = .finishing
        closeMicrophone()
        feed.endAudio()
    }

    /// Drops what is still on its way: the words were sent, or typed over.
    func cancel() {
        guard phase != .idle else { return }
        finish()
    }

    /// Drops what was said, back to what was typed.
    func discard() {
        guard phase != .idle else { return }
        let typed = base
        let field = text
        finish()
        field?.wrappedValue = typed
    }

    /// The field's text changed: typing takes over, and nothing heard may
    /// land on top of it.
    func edited(_ now: String) {
        if phase != .idle, now != written { cancel() }
    }

    private func begin() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: .duckOthers)
        try session.setActive(true, options: .notifyOthersOnDeactivation)

        try recognize()
        let engine = AVAudioEngine()
        self.engine = engine
        Self.tap(engine.inputNode, into: feed)
        engine.prepare()
        try engine.start()
        armQuiet()
        interruptions = Task { [weak self] in
            for await _ in NotificationCenter.default.notifications(named: AVAudioSession.interruptionNotification).map({ _ in () }) {
                self?.stop()
            }
        }
    }

    /// One recognizer run over the open microphone.
    private func recognize() throws {
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else {
            throw CocoaError(.featureUnsupported)
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        run += 1
        let current = run
        runStarted = .now
        feed.send(to: request)
        task = Self.recognize(recognizer, request) { [weak self] words, phraseEnded, done in
            Task { @MainActor in self?.hear(words, phraseEnded: phraseEnded, done: done, run: current) }
        }
    }

    private func hear(_ words: String?, phraseEnded: Bool, done: Bool, run: Int) {
        guard run == self.run, phase != .idle else { return }
        if let words {
            phrases.hear(words, ended: phraseEnded)
            guard write() else { return cancel() }
            if phase == .listening { armQuiet() }
        }
        guard done else { return }
        let empty = words == nil && Date.now.timeIntervalSince(runStarted) < 1
        emptyRuns = empty ? emptyRuns + 1 : 0
        phrases.runEnded()
        guard phase == .listening, emptyRuns < Self.maxEmptyRuns else { return finish() }
        do { try recognize() } catch { finish() }
    }

    /// The words into the field; false when it was edited since the last ones.
    private func write() -> Bool {
        guard let text, text.wrappedValue == written else { return false }
        heard = phrases.text
        written = joinDictation(base, heard)
        text.wrappedValue = written
        return true
    }

    private func armQuiet() {
        quiet?.cancel()
        quiet = Task { [weak self] in
            try? await Task.sleep(for: Self.quietLimit)
            guard !Task.isCancelled else { return }
            self?.stop()
        }
    }

    private func closeMicrophone() {
        guard let engine else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        self.engine = nil
        interruptions?.cancel()
        interruptions = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func finish() {
        run += 1
        quiet?.cancel()
        quiet = nil
        closeMicrophone()
        feed.endAudio()
        task?.cancel()
        task = nil
        text = nil
        phase = .idle
    }

    // The audio tap and the recognizer call back off the main actor, so
    // their closures are made here, outside it.

    nonisolated private static func allowed() async -> Bool {
        let speech = await withCheckedContinuation { (done: CheckedContinuation<SFSpeechRecognizerAuthorizationStatus, Never>) in
            SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
        }
        guard speech == .authorized else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }

    nonisolated private static func tap(_ input: AVAudioInputNode, into feed: VoiceFeed) {
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { @Sendable buffer, _ in
            feed.hear(buffer)
        }
    }

    nonisolated private static func recognize(
        _ recognizer: SFSpeechRecognizer,
        _ request: SFSpeechAudioBufferRecognitionRequest,
        _ onResult: @escaping @Sendable (String?, Bool, Bool) -> Void
    ) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { @Sendable result, error in
            onResult(result?.bestTranscription.formattedString,
                     result?.speechRecognitionMetadata != nil,
                     error != nil || (result?.isFinal ?? false))
        }
    }
}

/// Between the microphone's thread and the rest: passes the audio to the
/// recognizer run of the moment, and keeps the bars it measured for the view.
final class VoiceFeed: Sendable {
    private struct State {
        var meter = VoiceMeter()
        /// When the first audio came, for the bars' scroll.
        var began: Date?
        var request: SFSpeechAudioBufferRecognitionRequest?
    }

    private let state = Mutex(State())

    /// The bars so far and when the first began; nil before any audio.
    var bars: (heights: [Float], began: Date)? {
        state.withLock { state in
            guard let began = state.began else { return nil }
            return (heights: state.meter.bars, began: began)
        }
    }

    func reset() {
        state.withLock { state in
            state.meter = VoiceMeter()
            state.began = nil
        }
    }

    func send(to request: SFSpeechAudioBufferRecognitionRequest) {
        nonisolated(unsafe) let request = request
        state.withLock { $0.request = request }
    }

    func endAudio() {
        state.withLock { state in
            state.request?.endAudio()
            state.request = nil
        }
    }

    func hear(_ buffer: AVAudioPCMBuffer) {
        nonisolated(unsafe) let buffer = buffer
        state.withLock { state in
            state.request?.append(buffer)
            guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            if state.began == nil { state.began = .now }
            state.meter.hear(UnsafeBufferPointer(start: samples, count: Int(buffer.frameLength)),
                             sampleRate: buffer.format.sampleRate)
        }
    }
}
