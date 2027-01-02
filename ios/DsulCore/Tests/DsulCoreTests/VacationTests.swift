import Foundation
import Testing
@testable import DsulCore

/// The vacation page's questions (lib/away.ts, lib/away-actions.ts) and its
/// write (lib/app-vacation.ts).
@Suite struct VacationTests {
    private let today = DayString("2026-10-11")!

    private func habit(_ title: String, done: [String] = [], parent: String? = nil) -> Item {
        var item = Item(id: UUID(), type: "habit", title: title, repeatFrequency: "daily", parentItemId: parent)
        item.completedDates = done
        return item
    }

    @Test func theTripYouAreOnAndTheOneComing() {
        let open = AwayPeriod(id: "a", startsOn: "2026-10-11")
        #expect(currentAway([open], today: today)?.id == "a")
        #expect(upcomingAway([open], today: today) == nil)
        // The day back is not a day away.
        let over = AwayPeriod(id: "b", startsOn: "2026-10-01", endsOn: "2026-10-11")
        #expect(currentAway([over], today: today) == nil)
        let coming = AwayPeriod(id: "c", startsOn: "2026-10-12")
        #expect(currentAway([over, coming], today: today) == nil)
        #expect(upcomingAway([over, coming], today: today)?.id == "c")
    }

    /// tests/unit/away.test.ts, "vacationTasks", on the same trips.
    @Test func theLastTripsTasksHaveAHeadingForTwoWeeks() {
        let a = UUID(), b = UUID()
        func trip(_ end: String?, _ tasks: [UUID: String], settled: String? = "2026-10-01T08:00:00Z") -> AwayPeriod {
            AwayPeriod(id: end ?? "open", startsOn: "2026-09-01", endsOn: end, fromTrip: tasks, settledAt: settled)
        }
        #expect(vacationTasks([], today: today) == nil)
        #expect(vacationTasks([trip("2026-09-27", [a: "2026-09-20"])], today: today) == [a: "2026-09-20"])
        #expect(vacationTasks([trip("2026-09-26", [a: "2026-09-20"])], today: today) == nil)
        #expect(vacationTasks([trip("2026-10-01", [a: "2026-09-20"], settled: nil)], today: today) == nil)
        #expect(vacationTasks([trip(nil, [a: "2026-09-20"])], today: today) == nil)
        #expect(vacationTasks([trip("2026-10-01", [a: "2026-09-20"]), trip("2026-10-09", [b: "2026-10-08"]),
                               trip("2026-10-10", [:])], today: today) == [b: "2026-10-08"])
    }

    @Test func keepsWhatWasDoneEveryDayThisMonth() {
        let month = (1...30).map { today.adding(days: -$0).description }
        let meds = habit("Meds", done: month)
        let gym = habit("Gym", done: Array(month.dropLast()))
        let step = habit("Step", done: [], parent: "p")
        let task = Item(id: UUID(), type: "task", title: "Task")
        #expect(suggestKeeps([gym, meds, task], today: today) == [meds.id])
        #expect(keepChoices([meds, gym, step, task]).map(\.title) == ["Gym", "Meds"])
    }

    /// tests/unit/away-keep.test.ts, on the same shape.
    @Test func theListFoldsHabitsUnderTheirRoutineAndProject() {
        func inProject(_ title: String, _ project: String?) -> Item {
            var item = habit(title)
            item.project = project
            return item
        }
        let a = habit("a"), b = inProject("b", "Home"), c = inProject("c", "work")
        let d = habit("d"), e = inProject("e", "Work")
        let items = [d, c, b, a, e]
        let hidden = UUID()
        let routines = [Routine(id: "am", name: "am", itemIds: [b.id, a.id, hidden]),
                        Routine(id: "pm", name: "pm", itemIds: [b.id])]
        let (groups, loose) = keepGroups(items, routines: routines)
        #expect(groups.map(\.name) == ["am", "pm", "Home", "work"])
        #expect(groups.map { $0.items.map(\.title) } == [["b", "a"], ["b"], ["b"], ["c", "e"]])
        #expect(loose.map(\.title) == ["d"])

        var keep = AwayKeep()
        keep.set(groups[0], to: true, routines: routines)
        #expect(keep.routineIds == ["am"])
        #expect(keep.itemIds.isEmpty)
        #expect(groups.map { keep.state(of: $0, routines: routines).box } == [.on, .on, .on, .off])
        #expect(keep.names(items, routines: routines) == ["am"])

        // Unticked under the routine: the rest of it stays, unseen members too.
        keep.set(b.id, to: false, routines: routines)
        #expect(keep.routineIds.isEmpty)
        #expect(Set(keep.itemIds) == [a.id, hidden])
        #expect(keep.state(of: groups[0], routines: routines).box == .some)
        #expect(keep.state(of: groups[0], routines: routines).kept == 1)

        keep.set(groups[0], to: false, routines: routines)
        #expect(keep.itemIds.isEmpty)
        keep.set(groups[3], to: true, routines: routines)
        #expect(Set(keep.itemIds) == [c.id, e.id])
        #expect(keep.names(items, routines: routines) == ["work"])
    }

    @Test func theWriteSendsOnlyWhatItHas() throws {
        let id = UUID(uuidString: "0D000000-0000-4000-8000-000000000003")!
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        func json(_ body: VacationWriteBody) throws -> String {
            String(decoding: try encoder.encode(body), as: UTF8.self)
        }
        let open = VacationWriteBody.start(startsOn: today, endsOn: nil, keep: AwayKeep(itemIds: [id], routineIds: ["r"]),
                                           timeZone: "UTC")
        #expect(try json(open) == #"{"action":"start","keep":{"itemIds":["0d000000-0000-4000-8000-000000000003"],"#
            + #""routineIds":["r"]},"startsOn":"2026-10-11","timeZone":"UTC"}"#)
        #expect(try json(.end(timeZone: nil)) == #"{"action":"end"}"#)
    }

    @Test func theAnswerNeedsItsTrips() throws {
        let answer = try JSONDecoder().decode(
            VacationAnswer.self, from: Data(#"{"awayPeriods":[{"id":"a","startsOn":"2026-10-11"},7]}"#.utf8))
        #expect(answer.awayPeriods.map(\.id) == ["a"])
        #expect(throws: (any Error).self) {
            _ = try JSONDecoder().decode(VacationAnswer.self, from: Data("{}".utf8))
        }
    }
}
