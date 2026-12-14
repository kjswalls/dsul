import Foundation
import Testing
@testable import DsulCore

/// The Undo after a chat card (CardUndo.swift): every applied row put back
/// through ordinary writes, last row first, and no Undo at all when one row
/// can't be put back.
@Suite struct CardUndoTests {
    static let a = UUID(uuidString: "00000000-0000-4000-8000-0000000000a1")!
    static let b = UUID(uuidString: "00000000-0000-4000-8000-0000000000b2")!

    private func item(_ steps: [ProposalItemStep], before: Item, memberships: Set<String> = [],
                      roles: [String: String] = [:]) -> CardApplied {
        .item(before: before, memberships: memberships, goalRoles: roles, steps: steps)
    }

    @Test func createsAreDeletedAndRowsGoBackLastFirst() {
        let dentist = Item(id: Self.b, title: "Dentist", status: "pending", startDate: "2026-12-14", priority: nil)
        let steps = cardUndoSteps([
            .created(Self.a),
            item([.title("Dentist at 9"), .priority("high")], before: dentist),
        ])
        #expect(steps == [
            .item(Self.b, [.title("Dentist"), .priority(nil)]),
            .deleteItem(Self.a),
        ])
    }

    @Test func aMoveGoesBackToItsDayAndTime() {
        let timed = Item(id: Self.a, title: "Call", startDate: "2026-12-14", startTime: "09:30:00", timeBucket: "morning")
        #expect(cardUndoSteps([item([.move("2026-12-21")], before: timed)])
                == [.item(Self.a, [.schedule(date: "2026-12-14", startTime: "09:30")])])
        let untimed = Item(id: Self.a, title: "Call", startDate: "2026-12-14", timeBucket: "evening")
        #expect(cardUndoSteps([item([.move("2026-12-21"), .time(bucket: nil, startTime: .set("10:00"))], before: untimed)])
                == [.item(Self.a, [.move("2026-12-14"), .time(bucket: .set("evening"), startTime: .clear)])])
        let braindump = Item(id: Self.a, title: "Call", isScheduled: false)
        #expect(cardUndoSteps([item([.move("2026-12-21")], before: braindump)]) == [.item(Self.a, [.unschedule])])
        let bucketed = Item(id: Self.a, title: "Call", startDate: "2026-12-14", timeBucket: "afternoon")
        #expect(cardUndoSteps([item([.unschedule], before: bucketed)])
                == [.item(Self.a, [.move("2026-12-14"), .time(bucket: .set("afternoon"), startTime: .clear)])])
        let onlyTime = Item(id: Self.a, title: "Call", startDate: "2026-12-14", timeBucket: "anytime")
        #expect(cardUndoSteps([item([.time(bucket: .set("morning"), startTime: nil)], before: onlyTime)])
                == [.item(Self.a, [.time(bucket: .set("anytime"), startTime: .clear)])])
    }

    @Test func verbsAndMembershipsFlipBackOnlyWhenTheyChanged() {
        let walk = Item(id: Self.a, type: "habit", title: "Walk", status: "pending", repeatFrequency: "daily",
                        completedDates: ["2026-12-13"])
        let steps = cardUndoSteps([item([
            .complete(date: "2026-12-14", done: true),
            .complete(date: "2026-12-13", done: true),
            .skip(date: "2026-12-15", skipped: true),
            .collect(kind: "routine", containerId: "r1", member: true),
            .collect(kind: "season", containerId: "s1", member: true),
            .goal(goalId: "g1", member: true, role: "milestone"),
            .goal(goalId: "g2", member: true, role: nil),
            .goal(goalId: "g3", member: true, role: nil),
            .pause(until: "2026-12-20"),
        ], before: walk, memberships: ["season:s1"], roles: ["g1": "member", "g3": "milestone"])])
        #expect(steps == [.item(Self.a, [
            .complete(date: "2026-12-14", done: false),
            .skip(date: "2026-12-15", skipped: false),
            .collect(kind: "routine", containerId: "r1", member: false),
            .goal(goalId: "g1", member: true, role: "member"),
            .goal(goalId: "g2", member: false, role: nil),
            .goal(goalId: "g3", member: true, role: "milestone"),
            .resume,
        ])])
    }

    @Test func fieldsGoBackToWhatTheyWere() {
        let task = Item(id: Self.a, title: "Bins", repeatFrequency: "custom", project: "Home", projectId: "p2",
                        notes: "n", repeatDays: [1, 3])
        let steps = cardUndoSteps([item([.notes(nil), .repeats(frequency: "daily", days: nil, monthDay: nil),
                                          .project(id: "p1", name: "Work"), .timesPerDay(3)], before: task)])
        #expect(steps == [.item(Self.a, [.notes("n"), .repeats(frequency: "custom", days: [1, 3], monthDay: nil),
                                          .project(id: "p2", name: "Home"), .timesPerDay(1)])])
    }

    @Test func aRowThatCantGoBackMeansNoUndo() {
        let task = Item(id: Self.a, title: "Bins", status: "pending")
        #expect(cardUndoSteps([.created(Self.b), item([.delete], before: task)]) == nil)
        #expect(cardUndoSteps([item([.resetStreak], before: task)]) == nil)
        #expect(cardUndoSteps([item([.letGo], before: task)]) == nil)
        let before = CardContainerBefore(kind: "project", id: "p1", name: "Work")
        #expect(cardUndoSteps([.container(before: before, steps: [.delete])]) == nil)
    }

    @Test func containersGoBack() {
        let routine = CardContainerBefore(kind: "routine", id: "r1", name: "Morning", usualTime: nil, paused: false)
        #expect(cardUndoSteps([.container(before: routine, steps: [.rename("AM"), .usualTime("07:00"),
                                                                   .pause(until: nil)])])
                == [.container(kind: "routine", id: "r1", [.rename("Morning"), .usualTime(nil), .resume])])
        let season = CardContainerBefore(kind: "season", id: "s1", name: "Winter", state: "auto", startsOn: "2026-12-01")
        #expect(cardUndoSteps([.container(before: season, steps: [.seasonDates(startsOn: nil, endsOn: "2027-02-28"),
                                                                  .seasonState("active")])])
                == [.container(kind: "season", id: "s1", [.seasonDatesExact(startsOn: "2026-12-01", endsOn: nil),
                                                         .seasonState("auto")])])
    }

    @Test func aNewProjectRefilesItsMembersBackThenGoes() {
        let filed = Item(id: Self.a, title: "Bins", project: "Home", projectId: "p2")
        let loose = Item(id: Self.b, title: "Post")
        #expect(cardUndoSteps([.newContainer(kind: "project", id: "p9", refiled: [filed, loose])]) == [
            .item(Self.a, [.project(id: "p2", name: "Home")]),
            .item(Self.b, [.project(id: nil, name: nil)]),
            .deleteContainer(kind: "project", id: "p9"),
        ])
        #expect(cardUndoSteps([.newContainer(kind: "routine", id: "r9", refiled: [])])
                == [.deleteContainer(kind: "routine", id: "r9")])
    }

    @Test func thePillSaysHowManyChanges() {
        #expect(CardUndoCopy.line(1) == "Made 1 change")
        #expect(MoveUndoCopy.toast(CardUndoCopy.line(3)) == "Made 3 changes \u{00B7} Undo")
    }
}
