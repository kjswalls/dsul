import Foundation
import Testing
import DsulCore

// The web's own answers for lib/day-moves.ts, checked against DayMoves.swift.
// tests/unit/day-fixtures.test.ts runs every case through the real TS and
// commits the results to tests/fixtures/day/day-moves.json. Never edit the JSON
// by hand: regenerate it from the Vitest side (UPDATE_FIXTURES=1).

private struct DayCase: Decodable, Sendable {
    let name: String
    let item: Item
    let day: String
    let todayStr: String
    let originalDay: String?
    let movedTo: String?
    let canMove: Bool
}

private struct TargetCase: Decodable, Sendable {
    let name: String
    let item: Item
    let from: String
    let to: String?
    let todayStr: String
    let taken: Bool
    let allowed: Bool
}

private struct Fixture: Decodable, Sendable {
    let days: [DayCase]
    let targets: [TargetCase]
}

private enum FixtureError: Error {
    case notFound(String)
}

/// Walks up from this source file to the repo root (see RecurrenceFixtureTests.swift).
private func loadFixture(_ here: String = #filePath) throws -> Fixture {
    let relative = "tests/fixtures/day/day-moves.json"
    var dir: URL = URL(fileURLWithPath: here).deletingLastPathComponent()
    while dir.path != "/" && !dir.path.isEmpty {
        let candidate: URL = dir.appendingPathComponent(relative)
        if FileManager.default.fileExists(atPath: candidate.path) {
            let data: Data = try Data(contentsOf: candidate)
            return try JSONDecoder().decode(Fixture.self, from: data)
        }
        dir = dir.deletingLastPathComponent()
    }
    throw FixtureError.notFound("\(relative) above \(here)")
}

@Suite struct DayMovesFixtureTests {
    @Test func hasCasesForEveryAnswer() throws {
        let f = try loadFixture()
        #expect(Set(f.days.map(\.canMove)) == [true, false])
        #expect(Set(f.targets.map(\.allowed)) == [true, false])
        #expect(Set(f.targets.map(\.taken)) == [true, false])
    }

    @Test func whereAnOccurrenceStandsMatchesTheWeb() throws {
        for c in try loadFixture().days {
            #expect(originalDayOf(c.item, c.day) == c.originalDay, "\(c.name)")
            #expect(movedTo(c.item, c.day) == c.movedTo, "\(c.name)")
            #expect(canMoveDay(c.item, day: c.day, today: c.todayStr) == c.canMove, "\(c.name)")
        }
    }

    @Test func whereItMayGoMatchesTheWeb() throws {
        for c in try loadFixture().targets {
            #expect(isDayTaken(c.item, from: c.from, day: c.to ?? c.from) == c.taken, "\(c.name)")
            #expect(canMoveDayTo(c.item, from: c.from, to: c.to, today: c.todayStr) == c.allowed, "\(c.name)")
        }
    }
}
