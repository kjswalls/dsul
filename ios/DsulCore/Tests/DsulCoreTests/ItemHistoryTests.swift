import Foundation
import Testing
import DsulCore

// An item's History on the phone (ItemHistory.swift). The route's answer is
// pinned by tests/fixtures/app/item-history-response.json, which
// tests/unit/app-history.test.ts writes through the real route
// (UPDATE_FIXTURES=1); this file reads the same JSON, so a change to the
// route's shape the phone can't read turns CI red. The rest pins the grouping
// by the phone's day, the strip and the words against the web's.

private enum FixtureError: Error {
    case notFound(String)
}

/// Walks up from this source file to the repo root (see TrashTests.swift).
private func fixtureData(_ here: String = #filePath) throws -> Data {
    let relative = "tests/fixtures/app/item-history-response.json"
    var dir: URL = URL(fileURLWithPath: here).deletingLastPathComponent()
    while dir.path != "/" && !dir.path.isEmpty {
        let candidate: URL = dir.appendingPathComponent(relative)
        if FileManager.default.fileExists(atPath: candidate.path) {
            return try Data(contentsOf: candidate)
        }
        dir = dir.deletingLastPathComponent()
    }
    throw FixtureError.notFound("\(relative) above \(here)")
}

private func answer(_ json: String) throws -> ItemHistoryAnswer {
    return try JSONDecoder().decode(ItemHistoryAnswer.self, from: Data(json.utf8))
}

private func at(_ iso: String) -> Date {
    return parseTimestamp(iso)!
}

@Suite struct ItemHistoryTests {
    @Test func readsTheRoutesFixture() throws {
        let decoded = try JSONDecoder().decode(ItemHistoryAnswer.self, from: try fixtureData())
        #expect(decoded.dropped == 0)
        #expect(decoded.rows.map(\.key) == ["e5", "e4", "e3", "e2", "e1"])
        #expect(decoded.rows[0].icon == .done)
        #expect(decoded.rows[0].text == "Marked done")
        #expect(decoded.rows[0].by == nil)
        #expect(decoded.rows[1].by == "AI")
        #expect(decoded.rows[1].notYou)
        #expect(decoded.rows[2].happened == false)
        #expect(decoded.rows[4].icon == .added)
    }

    @Test func skipsUnreadableRowsAndReadsUnknownIconsAsEdits() throws {
        let decoded = try answer("""
        {"rows":[{"key":"a","at":"2026-12-17T10:00:00.000Z","icon":"sparkle","text":"Did a thing","by":null,"actor":"you","happened":true},
                 {"key":"b","at":"not a time","icon":"done","text":"x"},
                 {"key":"","at":"2026-12-17T10:00:00.000Z","text":"x"},
                 7]}
        """)
        #expect(decoded.rows.map(\.key) == ["a"])
        #expect(decoded.rows[0].icon == .edit)
        #expect(decoded.dropped == 3)
    }

    @Test func refusesAnAnswerWithNoRows() {
        #expect(throws: (any Error).self) { try answer("{}") }
    }

    @Test func pathIsLowercase() {
        let id = UUID(uuidString: "11111111-0000-4000-8000-00000000000A")!
        #expect(ItemHistoryRoutes.path(id) == "/api/app/items/11111111-0000-4000-8000-00000000000a/history")
    }

    @Test func groupsByThePhonesOwnDay() {
        // 02:00 UTC on Dec 18 is still Dec 17 in Los Angeles.
        let rows = [
            HistoryRow(key: "late", at: at("2026-12-18T02:00:00Z"), icon: .done, text: "Marked done", by: nil,
                       actor: "you", happened: true),
            HistoryRow(key: "edit", at: at("2026-12-17T20:00:00Z"), icon: .edit, text: "Edited the notes", by: nil,
                       actor: "you", happened: false),
            HistoryRow(key: "old", at: at("2025-12-30T20:00:00Z"), icon: .added, text: "Added", by: nil,
                       actor: "you", happened: true),
        ]
        let now = at("2026-12-18T20:00:00Z")
        let la = historyDays(rows, now: now, timeZone: "America/Los_Angeles")
        #expect(la.map(\.key) == ["2026-12-17", "2025-12-30"])
        #expect(la.map(\.label) == ["Yesterday", "Tue, Dec 30, 2025"])
        #expect(la[0].rows.map(\.key) == ["late", "edit"])

        let utc = historyDays(rows, now: now, timeZone: "UTC")
        #expect(utc.map(\.label) == ["Today", "Yesterday", "Tue, Dec 30, 2025"])

        #expect(editCount(la) == 1)
        #expect(historyCount(la) == 3)
        #expect(happenedOnly(la).flatMap(\.rows).map(\.key) == ["late", "old"])
        // A day left empty by what happened is dropped.
        #expect(happenedOnly(utc).map(\.key) == ["2026-12-18", "2025-12-30"])
    }

    @Test func stripIsFourteenDaysEndingToday() {
        let rows = [
            HistoryRow(key: "a", at: at("2026-12-18T18:00:00Z"), icon: .done, text: "x", by: nil, actor: "you",
                       happened: true),
            HistoryRow(key: "b", at: at("2026-12-18T17:00:00Z"), icon: .edit, text: "x", by: nil, actor: "you",
                       happened: false),
            HistoryRow(key: "c", at: at("2026-12-16T17:00:00Z"), icon: .moved, text: "x", by: nil, actor: "you",
                       happened: true),
            HistoryRow(key: "d", at: at("2026-11-01T17:00:00Z"), icon: .added, text: "x", by: nil, actor: "you",
                       happened: true),
        ]
        let days = historyDays(rows, now: at("2026-12-18T20:00:00Z"), timeZone: "UTC")
        let today = DayString("2026-12-18")!
        let strip = historyStrip(days, today: today)
        #expect(strip.count == 14)
        #expect(strip.first!.date.description == "2026-12-05")
        #expect(strip.last!.date == today)
        #expect(strip.last!.count == 2)
        #expect(strip[11].count == 1)
        #expect(strip.reduce(0) { $0 + $1.count } == 3)
        #expect(stripTotalWords(strip) == "3 changes")
        #expect(beadWords(strip[13], isToday: true) == "Today · 2 changes")
        #expect(beadWords(strip[11], isToday: false) == "Wed, Dec 16 · 1 change")
        #expect(beadWords(strip[0], isToday: false) == "Sat, Dec 5 · no changes")
        #expect(shortDayWords(strip[0].date) == "Dec 5")
        #expect(historyChipSpoken(1) == "History, 1 change")
        #expect([0, 1, 2, 3, 4, 9].map(beadLevel) == [0, 1, 2, 2, 3, 3])
    }
}
