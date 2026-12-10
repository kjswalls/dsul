import Foundation
import Testing
import DsulCore

// A habit's steps (Steps.swift): ticked per date into their own
// `completedDates`, never their status, as lib/planner-store.ts
// `toggleTaskStatus` does for a child of a `subtasksPerDay` parent.

@Suite struct StepsTests {
    let habit = Item(id: UUID(), type: "habit", title: "Stretch", repeatFrequency: "daily")
    let task = Item(id: UUID(), type: "task", title: "Groceries", status: "pending")

    @Test func onlyAHabitsSubtasksTickPerDay() {
        #expect(subtaskTicksPerDay(habit))
        #expect(!subtaskTicksPerDay(task))
        #expect(!subtaskTicksPerDay(Item(id: UUID(), type: "chore", title: "Bins")))
        #expect(!subtaskTicksPerDay(nil))
        #expect(caps("habit").subtasksPerDay)
        #expect(!caps("task").subtasksPerDay)
    }

    @Test func aStepFlipsItsDateAndNeverItsStatus() throws {
        let day = try #require(DayString("2026-12-10"))
        let other = try #require(DayString("2026-12-11"))
        let step = Item(id: UUID(), type: "task", title: "Neck", status: "pending",
                        parentItemId: habit.id.uuidString.lowercased())

        let on = try #require(stepTickIntent(step, on: day))
        #expect(on.done)
        let ticked = applyingStep(on, to: step, on: day)
        #expect(ticked.completedDates == ["2026-12-10"])
        #expect(ticked.status == "pending")
        #expect(isSubtaskDone(ticked, perDay: true, on: "2026-12-10"))
        #expect(!isSubtaskDone(ticked, perDay: true, on: "2026-12-11"))
        #expect(!isSubtaskDone(ticked, perDay: false, on: "2026-12-10"))

        // Another day starts open.
        #expect(try #require(stepTickIntent(ticked, on: other)).done)

        let off = try #require(stepTickIntent(ticked, on: day))
        #expect(!off.done)
        let unticked = applyingStep(off, to: ticked, on: day)
        #expect(unticked.completedDates.isEmpty)
        #expect(unticked.status == "pending")
    }

    @Test func progressCountsTheDay() {
        let a = Item(id: UUID(), title: "A", status: "pending", completedDates: ["2026-12-10"])
        let b = Item(id: UUID(), title: "B", status: "completed", completedDates: ["2026-12-09"])
        let perDay = subtaskProgress([a, b], perDay: true, on: "2026-12-10")
        #expect(perDay.done == 1 && perDay.total == 2)
        let once = subtaskProgress([a, b], perDay: false, on: "2026-12-10")
        #expect(once.done == 1 && once.total == 2)
    }

    @Test func theOfferSaysWhichDay() {
        #expect(StepCopy.finishOffer("Stretch", today: true) == "Last step done. Tick Stretch for today?")
        #expect(StepCopy.finishOffer("Stretch", today: false) == "Last step done. Tick Stretch for that day?")
    }
}
