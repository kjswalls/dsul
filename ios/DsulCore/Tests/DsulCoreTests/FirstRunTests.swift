import Foundation
import Testing
@testable import DsulCore

/// The phone's first run (FirstRun.swift): the tour shows only on the
/// account's own "not yet", the hints once each and never before the tour is
/// done, and the empty and day done words.
@Suite struct FirstRunTests {
    private func settings(onboarded: Bool?, dismissed: [String]? = []) -> PlannerSettings {
        PlannerSettings(onboardingCompleted: onboarded, dismissedNudges: dismissed)
    }

    @Test func theTourIsDueOnlyOnTheAccountsNo() {
        #expect(FirstRun.tourDue(settings(onboarded: false), isLive: true, hasLoaded: true, endedHere: false))
        #expect(!FirstRun.tourDue(settings(onboarded: true), isLive: true, hasLoaded: true, endedHere: false))
        // An older server sent nothing: done, never a tour it can't mark.
        #expect(!FirstRun.tourDue(settings(onboarded: nil), isLive: true, hasLoaded: true, endedHere: false))
        #expect(!FirstRun.tourDue(settings(onboarded: false), isLive: false, hasLoaded: true, endedHere: false))
        #expect(!FirstRun.tourDue(settings(onboarded: false), isLive: true, hasLoaded: false, endedHere: false))
        #expect(!FirstRun.tourDue(settings(onboarded: false), isLive: true, hasLoaded: true, endedHere: true))
    }

    @Test func theThirdCardFollowsChat() {
        let withChat = FirstRun.cards(chatAvailable: true)
        let without = FirstRun.cards(chatAvailable: false)
        #expect(withChat.map(\.title) == ["Get it out of your head.", "A place for the rest.", "Ask about your day."])
        #expect(without.last?.title == "Bring your own AI.")
        #expect(without.last?.offersSetUp == true)
        #expect(withChat.last?.offersSetUp == false)
        #expect(withChat.map(\.isLast) == [false, false, true])
        #expect(FirstRun.providers == ["OpenAI", "Anthropic", "Google Gemini", "OpenRouter", "OpenClaw"])
    }

    @Test func noCopyHasAnEmDashOrANameForTheAI() {
        let words = (FirstRun.cards(chatAvailable: true) + FirstRun.cards(chatAvailable: false))
            .flatMap { [$0.title, $0.body] } + PhoneHint.allCases.map(\.text)
        for line in words {
            #expect(!line.contains("\u{2014}"), "\(line)")
            #expect(!line.contains("Beacon"), "\(line)")
        }
    }

    @Test func theHintIdsAreTheWebsToo() {
        #expect(PhoneHint.allCases.map(\.id) == ["phone.hint.tick", "phone.hint.swipe", "phone.hint.drawer"])
    }

    @Test func hintsWaitForTheTourAndAKnownSet() {
        let scene = PhoneHint.Scene(tickableRows: 3, swipeableRows: 3, braindump: 2)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: false, scene: scene) == nil)
        #expect(PhoneHint.due(dismissed: nil, shown: [], tourDone: true, scene: scene) == nil)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: true, scene: scene) == .tick)
    }

    @Test func eachHintShowsOnceTheFirstTimeItApplies() {
        let one = PhoneHint.Scene(tickableRows: 1, swipeableRows: 1, braindump: 0)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: true, scene: one) == .tick)
        // Seen on the web, or here a moment ago and not yet read back.
        #expect(PhoneHint.due(dismissed: ["phone.hint.tick"], shown: [], tourDone: true, scene: one) == nil)
        #expect(PhoneHint.due(dismissed: [], shown: ["phone.hint.tick"], tourDone: true, scene: one) == nil)
        let two = PhoneHint.Scene(tickableRows: 2, swipeableRows: 2, braindump: 0)
        #expect(PhoneHint.due(dismissed: ["phone.hint.tick"], shown: [], tourDone: true, scene: two) == .swipe)
        let waiting = PhoneHint.Scene(tickableRows: 0, swipeableRows: 0, braindump: 1)
        #expect(PhoneHint.due(dismissed: ["streaks-on"], shown: [], tourDone: true, scene: waiting) == .drawer)
        let all = PhoneHint.allCases.map(\.id)
        #expect(PhoneHint.due(dismissed: all, shown: [], tourDone: true, scene: two) == nil)
    }

    @Test func theEmptyLineLinksBraindumpOnlyWhenSomethingWaits() {
        let three = EmptyLines.tail(braindump: 7)
        #expect(three.lead + (three.link ?? "") + three.end == "Type below, or bring 3 in from Braindump.")
        #expect(EmptyLines.tail(braindump: 1).link == "bring one in from Braindump")
        #expect(EmptyLines.tail(braindump: 2).link == "bring 2 in from Braindump")
        let none = EmptyLines.tail(braindump: 0)
        #expect(none.link == nil)
        #expect(none.lead == "Type below.")
    }

    @Test func theDayDoneWords() {
        #expect(DayDoneCopy.countLine(done: 9, tomorrow: 4) == "All 9 done. Tomorrow has 4 so far.")
        #expect(DayDoneCopy.countLine(done: 9, tomorrow: 0) == "All 9 done.")
        #expect(DayDoneCopy.countLine(done: 1, tomorrow: 1) == "The one thing is done. Tomorrow has 1 so far.")
        #expect(DayDoneCopy.foldTitle(9) == "Done \u{00B7} 9")
    }

    @Test func thePayloadCarriesTheFlagAndTheSet() throws {
        let json = #"{"onboardingCompleted":false,"dismissedNudges":["streaks-on",3,"phone.hint.tick"]}"#
        let s = try JSONDecoder().decode(PlannerSettings.self, from: Data(json.utf8))
        #expect(s.onboardingCompleted == false)
        #expect(s.dismissedNudges == ["streaks-on", "phone.hint.tick"])
        let older = try JSONDecoder().decode(PlannerSettings.self, from: Data("{}".utf8))
        #expect(older.onboardingCompleted == nil)
        #expect(older.dismissedNudges == nil)
        let unread = try JSONDecoder().decode(PlannerSettings.self, from: Data(#"{"dismissedNudges":null}"#.utf8))
        #expect(unread.dismissedNudges == nil)
    }
}
