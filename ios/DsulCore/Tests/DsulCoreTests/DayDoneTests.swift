import Foundation
import Testing
@testable import DsulCore

/// lib/day-done.ts, ported (DayDone.swift): the same cases as
/// tests/unit/day-done.test.ts. Two conditions: nothing that occurs and is
/// active today is still open, and at least one thing was genuinely done.
@Suite struct DayDoneTests {
    private let zone = "America/New_York"
    private let day = DayString("2026-08-10")!
    private let yesterday = "2026-08-09"
    /// Noon UTC, so the pause starts on the day in New York too.
    private let pausedAt = "2026-08-05T12:00:00Z"
    private let h = UUID(uuidString: "00000000-0000-4000-8000-000000000001")!
    private let h2 = UUID(uuidString: "00000000-0000-4000-8000-000000000002")!
    private let t = UUID(uuidString: "00000000-0000-4000-8000-000000000003")!

    private func habit(_ id: UUID? = nil, done: [String] = [], skipped: [String] = [], frequency: String = "daily",
                       status: String = "pending", startDate: String? = nil, timesPerDay: Int? = nil,
                       counts: [String: Int] = [:]) -> Item {
        Item(id: id ?? h, type: "habit", title: "Vitamins", status: status, startDate: startDate,
             repeatFrequency: frequency, streak: 0, timesPerDay: timesPerDay, completedDates: done,
             skippedDates: skipped, dailyCounts: counts)
    }

    private func task(_ id: UUID? = nil, status: String = "pending", startDate: String? = "2026-08-10",
                      parent: String? = nil, pausedAt: String? = nil) -> Item {
        Item(id: id ?? t, type: "task", title: "File taxes", status: status, startDate: startDate,
             parentItemId: parent, pausedAt: pausedAt, order: 0, isScheduled: false)
    }

    private func cleared(_ items: [Item], on d: DayString? = nil, routines: [Routine] = [],
                         seasons: [Season] = []) -> Bool {
        isDayCleared(items, on: d ?? day, timeZone: zone, routines: routines, seasons: seasons)
    }

    @Test func everythingDoneIsCleared() {
        #expect(cleared([habit(done: ["2026-08-10"]), task(status: "completed")]))
    }

    @Test func onePendingHoldsTheDayOpen() {
        #expect(!cleared([habit(done: ["2026-08-10"]), task()]))
    }

    @Test func anEmptyDayIsNotDone() {
        #expect(!cleared([]))
    }

    @Test func aPausedItemIsIgnored() {
        #expect(cleared([habit(done: ["2026-08-10"]), task(UUID(), pausedAt: pausedAt)]))
    }

    @Test func anItemHeldByAPausedRoutineIsIgnored() {
        let routine = Routine(id: "r", name: "Morning", pausedAt: pausedAt, itemIds: [h2])
        #expect(cleared([habit(done: ["2026-08-10"]), habit(h2)], routines: [routine]))
    }

    @Test func aCountedHabitClearsAtItsTarget() {
        #expect(!cleared([habit(timesPerDay: 3, counts: ["2026-08-10": 2])]))
        #expect(cleared([habit(timesPerDay: 3, counts: ["2026-08-10": 3])]))
    }

    @Test func braindumpOverdueAndSubtasksFallOut() {
        let done = habit(done: ["2026-08-10"])
        #expect(cleared([done, task(UUID(), startDate: nil)]))
        #expect(cleared([done, task(UUID(), startDate: yesterday)]))
        #expect(cleared([task(status: "completed"), task(UUID(), parent: t.uuidString.lowercased())]))
    }

    @Test func yesterdaysDayIsItsOwn() {
        let items = [habit(done: [yesterday]), task(UUID(), status: "completed", startDate: yesterday)]
        #expect(cleared(items, on: DayString(yesterday)!))
        #expect(!cleared(items))
    }

    @Test func skipsAndCancelsNeverEarnTheDay() {
        #expect(cleared([habit(done: ["2026-08-10"]), habit(h2, skipped: ["2026-08-10"])]))
        #expect(!cleared([habit(skipped: ["2026-08-10"]), habit(h2, skipped: ["2026-08-10"])]))
        #expect(!cleared([task(status: "cancelled")]))
    }

    @Test func aOneOffAsksItsTypesDoneStatus() {
        #expect(!cleared([habit(frequency: "none", status: "skipped", startDate: "2026-08-10")]))
        #expect(cleared([habit(frequency: "none", status: "done", startDate: "2026-08-10")]))
    }

    @Test func theCountIsTheDoneNotTheSkips() {
        let items = [habit(done: ["2026-08-10"]), task(status: "completed"), habit(h2, skipped: ["2026-08-10"])]
        #expect(dayDoneCount(items, on: day, timeZone: zone) == 2)
        #expect(dayDoneCount([habit(done: ["2026-08-10"]), task()], on: day, timeZone: zone) == nil)
        #expect(dayDoneCount([habit(skipped: ["2026-08-10"])], on: day, timeZone: zone) == nil)
    }
}
