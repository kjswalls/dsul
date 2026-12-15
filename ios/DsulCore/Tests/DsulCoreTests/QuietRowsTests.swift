import Foundation
import Testing
@testable import DsulCore

/// QuietRows.swift and RoutineWeeks.swift (calm Today, 2026-12-15): the one
/// row that is next, its one mark, the folded routine's and the leftovers
/// line's words, and the strip's "counts only from the day it was made".
@Suite struct QuietRowsTests {
    private func id(_ n: Int) -> UUID {
        UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", n))!
    }

    private func row(_ n: Int, open: Bool = true, start: Int? = nil, length: Int = 30) -> QuietRow {
        QuietRow(id: id(n), open: open, startMin: start, durationMin: length)
    }

    @Test func nextIsTheFirstOpenRowNotYetPast() {
        // 9:00 for 30m has passed at 10:00; 14:00 is ahead.
        let rows = [row(1, start: 9 * 60), row(2, start: 14 * 60), row(3)]
        #expect(nextUpId(rows, nowMin: 10 * 60) == id(2))
    }

    @Test func aRunningBlockIsNext() {
        let rows = [row(1, start: 9 * 60, length: 120), row(2)]
        #expect(nextUpId(rows, nowMin: 10 * 60) == id(1))
    }

    @Test func doneAndSkippedRowsAreNeverNext() {
        let rows = [row(1, open: false), row(2, open: false, start: 23 * 60), row(3)]
        #expect(nextUpId(rows, nowMin: 8 * 60) == id(3))
    }

    @Test func untimedRowsAreAlwaysAhead() {
        #expect(nextUpId([row(1), row(2)], nowMin: 23 * 60) == id(1))
    }

    @Test func everyOpenRowPastFallsBackToTheFirstOpen() {
        let rows = [row(1, open: false), row(2, start: 8 * 60), row(3, start: 9 * 60)]
        #expect(nextUpId(rows, nowMin: 22 * 60) == id(2))
    }

    @Test func nothingOpenIsNoNext() {
        #expect(nextUpId([row(1, open: false)], nowMin: 0) == nil)
        #expect(nextUpId([], nowMin: 0) == nil)
    }

    @Test func lengthOnlyWhenTheItemHasOne() {
        #expect(quietLength(nil) == nil)
        #expect(quietLength(0) == nil)
        #expect(quietLength(30) == "30m")
        #expect(quietLength(90) == "1h 30m")
        #expect(quietLength(60) == "1h")
    }

    @Test func words() {
        #expect(routineCountText(done: 0, total: 4) == "0 of 4")
        #expect(leftoversLineText(5) == "5 left from earlier")
        #expect(leftoversLineText(1) == "1 left from earlier")
        #expect(leftoversLineSpoken(5) == "5 left from earlier, Sort")
        // No em dashes in copy.
        #expect(!leftoversLineText(3).contains("\u{2014}"))
    }

    // MARK: The strip counts a habit from the day it was made

    private let zone = "America/New_York"

    private func habit(_ n: Int, created: String?) -> Item {
        Item(id: id(n), type: "habit", title: "H\(n)", repeatFrequency: "daily", createdAt: created)
    }

    private func schedule(_ days: [String], members: [Int]) -> ContainerSchedule {
        ContainerSchedule(days: days.map { d in
            ScheduleDay(date: DayString(d)!, occurrences: members.map {
                ScheduleOccurrence(itemId: id($0), date: DayString(d)!, state: .open, once: false)
            })
        }, unscheduled: [])
    }

    @Test func createdDayIsTheUsersDay() {
        // 02:00 UTC on the 10th is still the 9th in New York.
        #expect(createdDay(habit(1, created: "2026-08-10T02:00:00+00:00"), timeZone: zone) == DayString("2026-08-09"))
        #expect(createdDay(habit(1, created: nil), timeZone: zone) == nil)
        #expect(createdDay(habit(1, created: "yesterday"), timeZone: zone) == nil)
    }

    @Test func daysBeforeAHabitWasMadeDontCountIt() {
        let s = schedule(["2026-08-08", "2026-08-09", "2026-08-10"], members: [1, 2])
        let items = [habit(1, created: "2026-08-01T12:00:00Z"), habit(2, created: "2026-08-09T15:00:00.123456+00:00")]
        let out = sinceCreated(s, items: items, timeZone: zone)
        #expect(out.days.map { $0.occurrences.map(\.itemId) } == [[id(1)], [id(1), id(2)], [id(1), id(2)]])
    }

    @Test func noCreatedAtCountsEveryDay() {
        let s = schedule(["2026-08-08", "2026-08-09"], members: [1])
        #expect(sinceCreated(s, items: [habit(1, created: nil)], timeZone: zone) == s)
    }

    @Test func aOneOffKeepsItsOwnDate() {
        let task = Item(id: id(3), type: "task", title: "T", startDate: "2026-08-08",
                        createdAt: "2026-08-10T12:00:00Z")
        let s = schedule(["2026-08-08"], members: [3])
        #expect(sinceCreated(s, items: [task], timeZone: zone) == s)
    }

    @Test func createdAtDecodesLeniently() throws {
        let json = #"{"id":"00000000-0000-4000-8000-000000000001","type":"habit","title":"H","createdAt":"2026-08-01T12:00:00Z"}"#
        let item = try JSONDecoder().decode(Item.self, from: Data(json.utf8))
        #expect(item.createdAt == "2026-08-01T12:00:00Z")
        let bare = #"{"id":"00000000-0000-4000-8000-000000000001","type":"habit","title":"H","createdAt":5}"#
        #expect(try JSONDecoder().decode(Item.self, from: Data(bare.utf8)).createdAt == nil)
    }

    // MARK: The day's Paused line (lib/day-items.ts pausedOn)

    @Test func pausedLineNamesAnItemPausedOnItsOwn() {
        let day = DayString("2026-08-10")!
        let paused = Item(id: id(1), type: "habit", title: "Stretch", status: "pending", timeBucket: "anytime",
                          repeatFrequency: "daily", pausedAt: "2026-08-05T12:00:00Z")
        let free = Item(id: id(2), type: "habit", title: "Walk", status: "pending", timeBucket: "anytime",
                        repeatFrequency: "daily")
        let inactive = inactiveItemIdsOn(items: [paused, free], date: day, timeZone: zone)
        #expect(inactive == [id(1)])
        let line = pausedOn(tasks: [], habits: [paused, free], projects: [], date: day, timeZone: zone,
                            showCompletedTasks: true, inactive: inactive, routines: [], seasons: [])
        #expect(line?.items.map(\.id) == [id(1)])
        #expect(line?.count == 1)
        // Nothing held back: no line.
        #expect(pausedOn(tasks: [], habits: [free], projects: [], date: day, timeZone: zone,
                         showCompletedTasks: true, inactive: [], routines: [], seasons: []) == nil)
    }
}
