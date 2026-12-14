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

    private func due(_ s: PlannerSettings, isLive: Bool = true, hasLoaded: Bool = true, endedHere: Bool = false,
                     fresh: Bool = true) -> Bool {
        FirstRun.tourDue(s, isLive: isLive, hasLoaded: hasLoaded, endedHere: endedHere, freshAccount: fresh)
    }

    @Test func theTourIsDueOnlyOnTheAccountsNo() {
        #expect(due(settings(onboarded: false)))
        #expect(!due(settings(onboarded: true)))
        // An older server sent nothing: done, never a tour it can't mark.
        #expect(!due(settings(onboarded: nil)))
        #expect(!due(settings(onboarded: false), isLive: false))
        #expect(!due(settings(onboarded: false), hasLoaded: false))
        #expect(!due(settings(onboarded: false), endedHere: true))
    }

    @Test func anAccountWithItemsNeverToursWhateverItsFlag() {
        // Only ever used on the iPhone: a row made by another write, the
        // column's default false, months of items.
        #expect(!due(settings(onboarded: false), fresh: false))
    }

    @Test func theThirdCardFollowsChat() {
        let withChat = FirstRun.cards(chatAvailable: true)
        let without = FirstRun.cards(chatAvailable: false)
        #expect(withChat.map(\.title) == ["Get it out of your head.", "A place for the rest.", "Ask about your day."])
        // No model: two cards and no AI copy (the spec's quiet phone).
        #expect(without.map(\.title) == ["Get it out of your head.", "A place for the rest."])
        #expect(without.map(\.isLast) == [false, true])
        #expect(without.allSatisfy { !$0.offersSetUp && !$0.body.contains("AI") })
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

    @Test func anAddCallsForTheHintTheWebsDoes() {
        let today = "2026-12-13"
        #expect(PhoneHint.forCreated(date: today, recurring: false, today: today) == .tick)
        #expect(PhoneHint.forCreated(date: "2026-12-14", recurring: false, today: today) == nil)
        #expect(PhoneHint.forCreated(date: nil, recurring: false, today: today) == .drawer)
        #expect(PhoneHint.forCreated(date: nil, recurring: true, today: today) == nil)
    }

    @Test func hintsWaitForTheTourAndAKnownSet() {
        let scene = PhoneHint.Scene(added: .tick, swipeableRows: 3)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: false, scene: scene) == nil)
        #expect(PhoneHint.due(dismissed: nil, shown: [], tourDone: true, scene: scene) == nil)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: true, scene: scene) == .tick)
    }

    @Test func eachHintShowsOnceTheFirstTimeItApplies() {
        // Rows already on today teach nothing until an add (as the web).
        let rows = PhoneHint.Scene(added: nil, swipeableRows: 1)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: true, scene: rows) == nil)
        let added = PhoneHint.Scene(added: .tick, swipeableRows: 1)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: true, scene: added) == .tick)
        // Seen on the web, or here a moment ago and not yet read back.
        #expect(PhoneHint.due(dismissed: ["phone.hint.tick"], shown: [], tourDone: true, scene: added) == nil)
        #expect(PhoneHint.due(dismissed: [], shown: ["phone.hint.tick"], tourDone: true, scene: added) == nil)
        let two = PhoneHint.Scene(added: nil, swipeableRows: 2)
        #expect(PhoneHint.due(dismissed: [], shown: [], tourDone: true, scene: two) == .swipe)
        // The add's hint goes first, then the swipe.
        let both = PhoneHint.Scene(added: .drawer, swipeableRows: 2)
        #expect(PhoneHint.due(dismissed: ["streaks-on"], shown: [], tourDone: true, scene: both) == .drawer)
        #expect(PhoneHint.due(dismissed: ["phone.hint.drawer"], shown: [], tourDone: true, scene: both) == .swipe)
        let all = PhoneHint.allCases.map(\.id)
        #expect(PhoneHint.due(dismissed: all, shown: [], tourDone: true, scene: both) == nil)
    }

    @Test func theEmptyLineLinksBraindumpOnlyWhenSomethingWaits() {
        let three = EmptyLines.tail(braindump: 7)
        #expect(three.lead + (three.link ?? "") + three.end == "Type below, or bring 3 in from Braindump.")
        #expect(EmptyLines.tail(braindump: 1).link == "bring 1 in from Braindump")
        #expect(EmptyLines.tail(braindump: 2).link == "bring 2 in from Braindump")
        let none = EmptyLines.tail(braindump: 0)
        #expect(none.link == nil)
        #expect(none.lead == "Type below to add something.")
    }

    @Test func theDayDoneWords() {
        #expect(DayDoneCopy.countLine(done: 9, tomorrow: 4) == "All 9 done. Tomorrow has 4 so far.")
        #expect(DayDoneCopy.countLine(done: 9, tomorrow: 0) == "All 9 done. Nothing on tomorrow yet.")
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
