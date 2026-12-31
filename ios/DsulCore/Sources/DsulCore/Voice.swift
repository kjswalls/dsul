import Foundation

// Speaking to Ask (Kirby's pick "Bars", 2026-12-31): the parts with no UI in
// them. The web's twins are hooks/use-dictation.ts (what was heard, joined)
// and components/ai/voice-field.tsx (the letters fading in, the bars' pace).
// The bars' heights are the phone's own: it can hear how loud you are, which
// the web's made-up wave can't.

/// `joinDictation`: what was there, then what was heard, one space between.
public func joinDictation(_ base: String, _ heard: String) -> String {
    let said = heard.trimmingCharacters(in: .whitespacesAndNewlines)
    if said.isEmpty { return base }
    if base.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return said }
    return base.last?.isWhitespace == true ? base + said : base + " " + said
}

/// What a dictation has heard so far, over phrases and recognizer runs.
/// Apple's recognizer reports a phrase whole each time, and after a pause it
/// may carry on from the last phrase or start again from nothing; either way
/// nothing is lost or counted twice.
public struct HeardPhrases: Sendable, Equatable {
    private var settled = ""
    private var phrase = ""
    private var phraseEnded = false

    public init() {}

    public var text: String { joinDictation(settled, phrase) }

    /// The recognizer's words for the current phrase. `ended`: it marked the
    /// phrase as finished.
    public mutating func hear(_ words: String, ended: Bool = false) {
        guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            phraseEnded = phraseEnded || ended
            return
        }
        if startsAgain(words) {
            settled = joinDictation(settled, phrase)
        }
        phrase = words
        phraseEnded = ended
    }

    /// The recognizer's run is over; the next one starts from nothing.
    public mutating func runEnded() {
        settled = joinDictation(settled, phrase)
        phrase = ""
        phraseEnded = false
    }

    private func startsAgain(_ words: String) -> Bool {
        let old = Self.plain(phrase), new = Self.plain(words)
        guard !old.isEmpty else { return false }
        let lead = min(2, old.count)
        if new.count >= old.count, Array(new.prefix(lead)) == Array(old.prefix(lead)) { return false }
        // Mid-phrase it only revises its words; losing over half of them is
        // a new phrase whose end it never marked.
        return phraseEnded || new.count * 2 < old.count
    }

    /// Lowercased words without their punctuation, which it revises freely.
    private static func plain(_ text: String) -> [String] {
        text.lowercased()
            .split(whereSeparator: \.isWhitespace)
            .map { $0.filter { $0.isLetter || $0.isNumber } }
            .filter { !$0.isEmpty }
    }
}

/// The heard words' letters, each with the moment it starts to fade in. A
/// letter keeps its moment while it keeps its place in its word, so when the
/// recognizer changes its mind only the letters that changed fade in again.
public struct FadingLetters: Sendable, Equatable {
    public struct Word: Sendable, Equatable {
        public var letters: [Character]
        public var starts: [TimeInterval]
    }

    /// Seconds a letter takes, and how far behind the one before it starts.
    public static let fade: TimeInterval = 0.28
    public static let stagger: TimeInterval = 0.038

    public private(set) var words: [Word] = []

    public init() {}

    public mutating func update(_ text: String, at now: TimeInterval) {
        let next = text.split(whereSeparator: \.isWhitespace).map(Array.init)
        words = next.enumerated().map { index, letters in
            let old = index < words.count ? words[index] : nil
            let starts = letters.enumerated().map { place, letter in
                if let old, place < old.letters.count, old.letters[place] == letter { return old.starts[place] }
                return now + Double(place) * Self.stagger
            }
            return Word(letters: letters, starts: starts)
        }
    }

    /// 0 before its moment, 1 once it is all there.
    public static func opacity(start: TimeInterval, at now: TimeInterval) -> Double {
        min(1, max(0, (now - start) / fade))
    }
}

/// Turns the microphone's samples into bars, one per `rate` seconds, each
/// 0 (quiet) to 1 (as loud as you have been lately).
public struct VoiceMeter: Sendable {
    /// Claude's pace, about 18 bars a second (`RATE`).
    public static let rate: TimeInterval = 0.055
    /// The range a bar covers, below the loudest lately; and the least that
    /// counts as loud, so a quiet room stays dots.
    private static let range: Float = 28
    private static let leastPeak: Float = -33
    /// How fast the loudest is forgotten, in dB a bar.
    private static let forget: Float = 0.15

    public private(set) var bars: [Float] = []
    private var peak: Float = VoiceMeter.leastPeak
    private var sum: Float = 0
    private var count = 0

    public init() {}

    public mutating func hear(_ samples: UnsafeBufferPointer<Float>, sampleRate: Double) {
        let size = max(1, Int(sampleRate * Self.rate))
        for sample in samples {
            sum += sample * sample
            count += 1
            if count >= size { close() }
        }
    }

    private mutating func close() {
        let power = sum / Float(count)
        let db = 10 * log10(max(power, 1e-9))
        peak = max(Self.leastPeak, max(db, peak - Self.forget))
        bars.append(min(1, max(0, (db - (peak - Self.range)) / Self.range)))
        sum = 0
        count = 0
    }
}
