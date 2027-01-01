import Foundation
import Testing
@testable import DsulCore

/// The Undo after a sorting swipe (MoveUndo.swift): the writes that put a row
/// back, from the item as it was, and the toast's words. Each inverse is
/// checked by applying it to the moved item with the same optimistic steps
/// the planner takes (`moving`, `unscheduling`, `skipping`).
@Suite struct MoveUndoTests {
    private let today = DayString("2026-12-13")!
    private let id = UUID(uuidString: "00000000-0000-4000-8000-0000000000aa")!

    private func task(date: String? = "2026-12-13", time: String? = nil, bucket: String? = "anytime",
                      scheduled: Bool = true) -> Item {
        Item(id: id, type: "task", title: "Call the bank", status: "pending", startDate: date, startTime: time,
             timeBucket: bucket, order: 0, isScheduled: scheduled)
    }

    private func name(_ day: DayString) -> String { "<\(day.description)>" }

    @Test func aCarryMovesBackToItsDay() {
        let before = task(date: "2026-12-13", bucket: "morning")
        let steps = moveUndoSteps(.carried(to: "2026-12-14"), before: before)
        #expect(steps == [.move(date: "2026-12-13")])
        // The carry kept the part, and the move back keeps it again.
        let back = moving(moving(before, to: "2026-12-14"), to: "2026-12-13")
        #expect(back == before)
    }

    @Test func aCarryOutOfBraindumpGoesBackToIt() {
        let before = task(date: nil, bucket: nil, scheduled: false)
        #expect(moveUndoSteps(.carried(to: "2026-12-14"), before: before) == [.unschedule])
        #expect(unscheduling(moving(before, to: "2026-12-14")) == before)
        // A time or a part it still carried would be lost on the way back.
        #expect(moveUndoSteps(.carried(to: "2026-12-14"), before: task(date: nil, time: "09:30")) == nil)
        #expect(moveUndoSteps(.carried(to: "2026-12-14"), before: task(date: nil, bucket: "morning")) == nil)
    }

    @Test func aHabitCarryHasNoUndo() {
        let habit = Item(id: id, type: "habit", title: "Stretch", status: "pending", repeatFrequency: "daily")
        #expect(moveUndoSteps(.carried(to: "2026-12-14"), before: habit) == nil)
        #expect(moveUndoSteps(.braindump, before: habit) == nil)
    }

    @Test func aTimedRowIsScheduledAgainAtItsTime() {
        let before = task(time: "09:30", bucket: "morning")
        #expect(moveUndoSteps(.braindump, before: before) == [.schedule(date: "2026-12-13", startTime: "09:30")])
    }

    @Test func aStoredSecondsTimeSendsHoursAndMinutes() {
        let before = task(time: "14:05:00", bucket: "afternoon")
        #expect(moveUndoSteps(.braindump, before: before) == [.schedule(date: "2026-12-13", startTime: "14:05")])
    }

    @Test func anUntimedRowMovesBackAndKeepsItsPart() {
        #expect(moveUndoSteps(.braindump, before: task(bucket: "anytime")) == [.move(date: "2026-12-13")])
        #expect(moveUndoSteps(.braindump, before: task(bucket: nil)) == [.move(date: "2026-12-13")])
        #expect(moveUndoSteps(.braindump, before: task(bucket: "evening"))
            == [.move(date: "2026-12-13"), .bucket("evening")])
        // Moving the unscheduled row back puts its date on and files it
        // Anytime, the part an Anytime row had.
        let before = task(bucket: "anytime", scheduled: false)
        #expect(moving(unscheduling(before), to: "2026-12-13") == before)
    }

    /// One turn goes back to the day it was on, its own or the one a first move gave it.
    @Test func aTurnGoesBackToTheDayItWasOn() {
        var gym = Item(id: id, type: "habit", title: "Gym", status: "pending", repeatFrequency: "custom", repeatDays: [0])
        let moved = movingDay(gym, from: "2026-12-13", to: "2026-12-15")
        #expect(moved.movedDates == ["2026-12-13": "2026-12-15"])
        #expect(moveUndoSteps(.turn(from: "2026-12-13", was: "2026-12-13", to: "2026-12-15"), before: gym)
            == [.moveDay(from: "2026-12-13", to: nil)])
        #expect(movingDay(moved, from: "2026-12-13", to: nil) == gym)
        gym = moved
        #expect(moveUndoSteps(.turn(from: "2026-12-13", was: "2026-12-15", to: "2026-12-16"), before: gym)
            == [.moveDay(from: "2026-12-13", to: "2026-12-15")])
        #expect(MoveUndoCopy.line(.turn(from: "2026-12-13", was: "2026-12-13", to: "2026-12-14"), today: today, dayName: name)
            == "Moved to Tomorrow")
    }

    /// The day's Moved line (lib/day-items.ts `movedOff`).
    @Test func whatLeftADayIsNamedOnThatDayAlone() {
        let gym = movingDay(
            Item(id: id, type: "habit", title: "Gym", status: "pending", timeBucket: "anytime", repeatFrequency: "custom",
                 repeatDays: [0]),
            from: "2026-12-13", to: "2026-12-15")
        func off(_ item: Item, _ day: String, inactive: Set<UUID> = []) -> [String] {
            movedOff(items: [item], projects: [], date: DayString(day)!, timeZone: "UTC", inactive: inactive).map(\.to)
        }
        #expect(off(gym, "2026-12-13") == ["2026-12-15"])
        #expect(off(gym, "2026-12-15") == [])
        #expect(off(gym, "2026-12-20") == [])
        #expect(off(gym, "2026-12-13", inactive: [id]) == [])
        // The repeat was edited since: the move says nothing.
        var edited = gym
        edited.repeatDays = [1]
        #expect(off(edited, "2026-12-13") == [])
        #expect(movedFrom(gym, on: "2026-12-15") == "2026-12-13")
        #expect(movedFrom(gym, on: "2026-12-20") == nil)
        #expect(dayWord("2026-12-15", beside: "2026-12-13") == "Tue")
        #expect(dayWord("2026-12-20", beside: "2026-12-13") == "Sun, Dec 20")
    }

    @Test func aBraindumpOfAnUndatedRowHasNoUndo() {
        #expect(moveUndoSteps(.braindump, before: task(date: nil)) == nil)
        #expect(moveUndoSteps(.braindump, before: task(date: "")) == nil)
    }

    @Test func aSkipIsUnskippedOnItsDay() {
        let before = Item(id: id, type: "habit", title: "Stretch", status: "pending", repeatFrequency: "daily",
                          streak: 2, currentDayCount: 0)
        #expect(moveUndoSteps(.skipped(on: "2026-12-13"), before: before) == [.unskip(date: "2026-12-13")])
        let back = skipping(skipping(before, on: "2026-12-13", skipped: true), on: "2026-12-13", skipped: false)
        #expect(back == before)
    }

    @Test func theToastSaysWhereItWent() {
        #expect(MoveUndoCopy.line(.braindump, today: today, dayName: name) == "Back in Braindump")
        #expect(MoveUndoCopy.line(.carried(to: "2026-12-14"), today: today, dayName: name) == "Moved to Tomorrow")
        #expect(MoveUndoCopy.line(.carried(to: "2026-12-13"), today: today, dayName: name) == "Moved to Today")
        #expect(MoveUndoCopy.line(.carried(to: "2026-12-20"), today: today, dayName: name)
            == "Moved to <2026-12-20>")
        #expect(MoveUndoCopy.line(.skipped(on: "2026-12-13"), today: today, dayName: name) == "Skipped today")
        #expect(MoveUndoCopy.line(.skipped(on: "2026-12-15"), today: today, dayName: name)
            == "Skipped <2026-12-15>")
        #expect(MoveUndoCopy.toast("Moved to Tomorrow") == "Moved to Tomorrow \u{00B7} Undo")
    }
}
