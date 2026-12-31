import Foundation
import Testing
@testable import DsulCore

/// lib/ai-openers.ts's `buildChatOpeners`, as tests/unit/ai-openers.test.ts
/// pins it, and ask-blank.tsx's band of tiles.
@Suite struct AskOpenersTests {
    private let today = DayString("2026-08-26")!
    private let morning = 9 * 60 + 30
    private let evening = 19 * 60

    private func task(_ start: String?, status: String = "pending", repeats: String? = nil,
                      parent: String? = nil, done: [String] = []) -> Item {
        Item(id: UUID(), title: "One", status: status, startDate: start, repeatFrequency: repeats,
             parentItemId: parent, completedDates: done)
    }

    private func ids(_ items: [Item], at minutes: Int, inactive: Set<UUID> = [], max: Int = 9) -> [String] {
        AskOpeners.build(items: items, today: today, inactiveIds: inactive, minutes: minutes, max: max).map(\.id)
    }

    @Test func anEmptyPlannerStillHasSomethingToSay() {
        #expect(ids([], at: morning) == ["plan", "reflect"])
        #expect(ids([], at: evening) == ["plan-tomorrow", "review", "reflect"])
    }

    @Test func theDayTurnsAtFour() {
        #expect(ids([], at: AskOpeners.eveningFrom - 1).first == "plan")
        #expect(ids([], at: AskOpeners.eveningFrom).first == "plan-tomorrow")
    }

    @Test func aBusyMorningSortsInsteadOfPlanning() {
        let five = (0..<5).map { _ in task("2026-08-26") }
        #expect(ids(five, at: morning).first == "plan")
        #expect(ids(five + [task("2026-08-26")], at: morning).first == "triage")
        // Done, ahead, a subtask, a series not begun: none is today's load.
        let not = [task("2026-08-26", status: "completed"), task("2026-08-27"),
                   task("2026-08-26", parent: UUID().uuidString), task("2026-12-01", repeats: "daily"),
                   task("2026-08-01", repeats: "daily", done: ["2026-08-26"])]
        #expect(ids(five + not, at: morning).first == "plan")
        #expect(ids(five + [task("2026-08-01", repeats: "daily")], at: morning).first == "triage")
        let habit = Item(id: UUID(), type: "habit", title: "Meds", status: "pending", repeatFrequency: "daily")
        #expect(ids(five + [habit], at: morning).first == "triage")
        #expect(ids(five + [habit], at: morning, inactive: [habit.id]).first == "plan")
    }

    @Test func whatHasBeenSittingIsOfferedOnlyWhenSomethingHas() {
        let old = task("2026-08-20")
        #expect(ids([old], at: morning) == ["plan", "let-go", "reflect"])
        #expect(ids([old], at: evening, max: AskOpeners.home) == ["plan-tomorrow", "let-go"])
        #expect(ids([old], at: morning, inactive: [old.id]) == ["plan", "reflect"])
    }

    @Test func theTilesAreTheWebs() throws {
        let tiles = AskTiles.phone
        #expect(tiles.count == 124)
        let first = try #require(tiles.first)
        #expect(first.x == 267.2 && first.y == 47.2 && first.size == 5.7)
        let last = try #require(tiles.last)
        #expect(last.x == 107.2 && last.y == 327.2 && last.size == 5.6)
        #expect(abs(tiles.map(\.size).reduce(0, +) - 1031.8) < 0.01)
    }
}
