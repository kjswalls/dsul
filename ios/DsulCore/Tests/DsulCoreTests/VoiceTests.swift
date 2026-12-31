import Foundation
import Testing
import DsulCore

/// hooks/use-dictation.ts and components/ai/voice-field.tsx, as
/// tests/unit/use-dictation.test.ts has them.
@Suite struct VoiceTests {
    @Test func joinsWithOneSpace() {
        #expect(joinDictation("", " hello ") == "hello")
        #expect(joinDictation("move", "gym") == "move gym")
        #expect(joinDictation("move ", "gym") == "move gym")
        #expect(joinDictation("move", "  ") == "move")
    }

    @Test func aPhraseIsReportedWholeEachTime() {
        var heard = HeardPhrases()
        heard.hear("Move")
        heard.hear("Move the dentist")
        heard.hear("Move the dentist.")
        #expect(heard.text == "Move the dentist.")
    }

    @Test func afterAPauseItMayStartAgainOrCarryOn() {
        var again = HeardPhrases()
        again.hear("Move the dentist", ended: true)
        again.hear("And")
        again.hear("And call Mom")
        #expect(again.text == "Move the dentist And call Mom")

        var on = HeardPhrases()
        on.hear("Move the dentist", ended: true)
        on.hear("Move the dentist, and call Mom")
        #expect(on.text == "Move the dentist, and call Mom")
    }

    @Test func aPhraseEndItNeverMarkedLosesNothing() {
        var heard = HeardPhrases()
        heard.hear("Move the dentist to Friday")
        heard.hear("And")
        #expect(heard.text == "Move the dentist to Friday And")
    }

    @Test func revisingItsFirstWordIsNotANewPhrase() {
        var heard = HeardPhrases()
        heard.hear("Moved the dentist")
        heard.hear("Move the dentist to")
        #expect(heard.text == "Move the dentist to")
    }

    @Test func aRunEndingKeepsItsWords() {
        var heard = HeardPhrases()
        heard.hear("Move gym")
        heard.runEnded()
        heard.hear("Move gym")
        #expect(heard.text == "Move gym Move gym")
    }

    @Test func onlyChangedLettersFadeInAgain() {
        var letters = FadingLetters()
        letters.update("call mum", at: 1)
        letters.update("call mom now", at: 5)
        #expect(letters.words[0].starts[0] == 1)
        #expect(letters.words[1].starts[0] == 1)
        #expect(letters.words[1].starts[1] == 5 + FadingLetters.stagger)
        #expect(letters.words[1].starts[2] == 1 + 2 * FadingLetters.stagger)
        #expect(letters.words[2].starts[0] == 5)
        #expect(FadingLetters.opacity(start: 5, at: 4) == 0)
        #expect(FadingLetters.opacity(start: 5, at: 6) == 1)
    }

    @Test func theMeterIsQuietInAQuietRoomAndTallForAVoice() {
        func bars(_ amplitude: Float) -> [Float] {
            var meter = VoiceMeter()
            let samples = (0..<16_000).map { amplitude * Float(sin(Double($0) * 0.1)) }
            samples.withUnsafeBufferPointer { meter.hear($0, sampleRate: 16_000) }
            return meter.bars
        }
        #expect(bars(0.0005).count == 18)
        #expect(bars(0.0005).allSatisfy { $0 < 0.1 })
        #expect(bars(0.1).allSatisfy { $0 > 0.6 })
    }
}
