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

    @Test func keepsWhatWasDoneEveryDayThisMonth() {
        let month = (1...30).map { today.adding(days: -$0).description }
        let meds = habit("Meds", done: month)
        let gym = habit("Gym", done: Array(month.dropLast()))
        let step = habit("Step", done: [], parent: "p")
        let task = Item(id: UUID(), type: "task", title: "Task")
        #expect(suggestKeeps([gym, meds, task], today: today) == [meds.id])
        #expect(keepChoices([meds, gym, step, task]).map(\.title) == ["Gym", "Meds"])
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
