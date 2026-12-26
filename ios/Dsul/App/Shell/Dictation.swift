import AVFoundation
import Speech
import SwiftUI

/// Ask's mic (Kirby, 2026-12-16: "the Ask input on mobile has a mic
/// button"). Apple's speech recognizer, kept on the phone where the phone can
/// do it, writes what it hears into the field after whatever was typed; the
/// question still waits for ↵. It stops on a tap, after a pause in speech, or
/// when the field goes away. The web's twin is hooks/use-dictation.ts.
@Observable @MainActor
final class Dictation {
    private(set) var listening = false

    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var onText: ((String) -> Void)?
    private var pause: Task<Void, Never>?

    /// Seconds of quiet after the last word before it stops by itself.
    private static let quiet: Duration = .seconds(2)

    func toggle(base: String, onText: @escaping (String) -> Void) {
        if listening { stop() } else { start(base: base, onText: onText) }
    }

    func start(base: String, onText: @escaping (String) -> Void) {
        guard !listening else { return }
        listening = true
        self.onText = onText
        Task {
            guard await Self.allowed(), listening else { return finish() }
            do { try begin(base: base) } catch { finish() }
        }
    }

    /// Ends the audio; the recognizer's last result then finishes the run.
    func stop() {
        guard listening else { return }
        pause?.cancel()
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        if task == nil { finish() }
    }

    private func begin(base: String) throws {
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else {
            throw CocoaError(.featureUnsupported)
        }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: .duckOthers)
        try session.setActive(true, options: .notifyOthersOnDeactivation)

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        let engine = AVAudioEngine()
        Self.tap(engine.inputNode, into: request)
        engine.prepare()
        try engine.start()
        self.engine = engine
        self.request = request
        task = Self.recognize(recognizer, request) { [weak self] heard, done in
            Task { @MainActor in self?.heard(heard, base: base, done: done) }
        }
        armPause()
    }

    private func heard(_ heard: String?, base: String, done: Bool) {
        guard listening else { return }
        if let heard { onText?(Self.join(base, heard)) }
        if done { finish() } else { armPause() }
    }

    private func armPause() {
        pause?.cancel()
        pause = Task { [weak self] in
            try? await Task.sleep(for: Self.quiet)
            guard !Task.isCancelled else { return }
            self?.stop()
        }
    }

    private func finish() {
        pause?.cancel()
        pause = nil
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        task?.cancel()
        engine = nil
        request = nil
        task = nil
        onText = nil
        listening = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// What was typed, then what was heard, one space between (the web's
    /// `joinDictation`).
    nonisolated static func join(_ base: String, _ heard: String) -> String {
        let said = heard.trimmingCharacters(in: .whitespacesAndNewlines)
        if said.isEmpty { return base }
        if base.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return said }
        return base.last?.isWhitespace == true ? base + said : base + " " + said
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

    nonisolated private static func tap(_ input: AVAudioInputNode, into request: SFSpeechAudioBufferRecognitionRequest) {
        nonisolated(unsafe) let request = request
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { @Sendable buffer, _ in
            request.append(buffer)
        }
    }

    nonisolated private static func recognize(
        _ recognizer: SFSpeechRecognizer,
        _ request: SFSpeechAudioBufferRecognitionRequest,
        _ onResult: @escaping @Sendable (String?, Bool) -> Void
    ) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { @Sendable result, error in
            onResult(result?.bestTranscription.formattedString, error != nil || (result?.isFinal ?? false))
        }
    }
}

/// The mic key: a plain grey key like +, inked while it listens (a tap then
/// stops it).
struct MicKey: View {
    var listening: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: listening ? "stop.fill" : "mic")
                .font(.system(size: listening ? 13 : 17, weight: .semibold))
                .foregroundStyle(listening ? Color(uiColor: .systemBackground) : Color.primary)
                .frame(width: ShellMetrics.fieldKey, height: ShellMetrics.fieldKey)
                .background(RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
                    .fill(listening ? AnyShapeStyle(Color.primary) : AnyShapeStyle(Color.primary.opacity(0.08))))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel(listening ? "Stop listening" : "Speak your question")
        .accessibilityAddTraits(listening ? .isSelected : [])
    }
}
