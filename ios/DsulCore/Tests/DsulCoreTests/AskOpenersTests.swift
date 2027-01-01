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
        let tiles = AskTiles.rest
        #expect(tiles.count == 124)
        let first = try #require(tiles.first)
        #expect(first.x == 267.2 && first.y == 47.2 && first.size == 5.7)
        let last = try #require(tiles.last)
        #expect(last.x == 107.2 && last.y == 327.2 && last.size == 5.6)
        #expect(abs(tiles.map(\.size).reduce(0, +) - 1031.8) < 0.01)
    }

    /// The numbers tests/unit/ask-tiles.test.ts pins on the web.
    @Test func theTilesMoveAsTheWebs() throws {
        let tiles = AskTiles.phone
        #expect(tiles.count == 135)
        for tile in tiles { #expect(abs(tile.weight(at: 0) - tile.v) < 1e-9) }
        let pinned: [(Double, Double)] = [(0, 37.8303), (1, 38.5637), (2.5, 43.2780), (20, 32.6805)]
        for (time, sum) in pinned {
            let got = tiles.map { $0.weight(at: time) }.reduce(0, +)
            #expect(abs(got - sum) < 0.001)
        }
        let unseen = AskTiles.face(0.04).map { $0.size }
        #expect(unseen == nil)
        let full = try #require(AskTiles.face(1))
        #expect(full.size == 16 && full.strength == 1)
    }

    @Test func theTilesGoQuietAsTheWebs() {
        let tiles = AskTiles.phone
        let strengths = tiles.compactMap { AskTiles.quietFace($0, weight: $0.v, quiet: 1, edge: 240)?.strength }
        #expect(strengths.count == 77)
        #expect(abs(strengths.reduce(0, +) - 10.9647) < 0.001)
        let past = tiles.filter { $0.cy >= 230 && AskTiles.quietFace($0, weight: $0.v, quiet: 1, edge: 240) != nil }
        #expect(past.isEmpty)
    }

    @Test func theTilesAreMixedAsTheWebs() {
        let shades = AskTiles.shades(near: AskTileColour(red: 0.7, green: 0.9, blue: 0.3),
                                     far: AskTileColour(red: 0.16, green: 0.62, blue: 0.62),
                                     ground: AskTileColour(red: 0.98, green: 0.98, blue: 0.98), t: 0.5)
        #expect(shades.count == 49)
        let half = shades[24]
        #expect(abs(half.red - 0.6685) < 0.001)
        #expect(abs(half.green - 0.8873) < 0.001)
        #expect(abs(half.blue - 0.7674) < 0.001)
    }
}
