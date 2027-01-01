import Foundation
import Testing
@testable import DsulCore

/// The web's cases (tests/unit/unsaved-clash.test.ts), asked of writes.
@Suite struct WaitingClashTests {
    private let made = Date(timeIntervalSince1970: 1_790_856_000)
    private let day = "2026-12-20"

    private func item(_ change: (inout Item) -> Void = { _ in }) -> Item {
        var item = Item(id: UUID(uuidString: "0d000000-0000-4000-8000-000000000001")!, title: "A", status: "pending")
        change(&item)
        return item
    }

    private func habit(_ change: (inout Item) -> Void = { _ in }) -> Item {
        return item { $0.type = "habit"; change(&$0) }
    }

    /// Each state, one write apart, all made at `made`; `theirs` last changed
    /// `before` seconds earlier, or later than all of them.
    private func judge(_ states: [Item], _ theirs: Item, before: TimeInterval? = nil) -> WaitingVerdict {
        var row = theirs
        row.updatedAt = toISOString(made.addingTimeInterval(-(before ?? -1)))
        return judgeWaiting(states, at: Array(repeating: made, count: states.count - 1), theirs: row, today: day)
    }

    @Test func whatNobodyElseChangedIsLeftAlone() {
        #expect(judge([item(), item { $0.title = "B" }], item { $0.notes = "theirs" }) == WaitingVerdict())
    }

    @Test func theNewestStandsWhenItCanBeTold() {
        let ours = [item(), item { $0.title = "B" }], theirs = item { $0.title = "C" }
        #expect(judge(ours, theirs) == WaitingVerdict(dropped: [0], lost: [0], again: [0]))
        #expect(judge(ours, theirs, before: 11) == WaitingVerdict())
        #expect(judge(ours, theirs, before: 1).lost == [0])
        // An older server says no time: theirs.
        #expect(judgeWaiting(ours, at: [made], theirs: theirs, today: day).lost == [0])
    }

    @Test func whatLandedUnansweredIsOurs() {
        let states = [item(), item { $0.title = "B" }, item { $0.title = "C" }]
        #expect(judge(states, item { $0.title = "B" }) == WaitingVerdict())
        // The server stamps a pause itself.
        let paused = [habit(), habit { $0.pausedAt = "2026-12-20T10:00:00.000Z" }]
        #expect(judge(paused, habit { $0.pausedAt = "2026-12-20T10:07:00+00:00" }) == WaitingVerdict())
    }

    @Test func aChangePutBackNeverWins() {
        let states = [item(), item { $0.title = "B" }, item()]
        #expect(judge(states, item { $0.title = "C" }, before: 60) == WaitingVerdict(dropped: [0, 1]))
        // One that did something else too is said.
        let mixed = [item(), item { $0.startTime = "09:00" }, item { $0.duration = 30 }]
        #expect(judge(mixed, item { $0.startTime = "11:00" }) == WaitingVerdict(dropped: [0, 1], lost: [1], again: [1]))
    }

    /// Two devices moved turns of one habit: each turn is a thing of its own.
    @Test func eachMovedTurnIsItsOwn() {
        let ours = [habit(), habit { $0.movedDates = ["2026-12-21": "2026-12-23"] }]
        #expect(judge(ours, habit { $0.movedDates = ["2026-12-28": "2026-12-30"] }) == WaitingVerdict())
        #expect(judge(ours, habit { $0.movedDates = ["2026-12-21": "2026-12-24"] }).lost == [0])
    }

    @Test func aPlaceIsOneThing() {
        let was = item { $0.startDate = "2026-12-20"; $0.startTime = "09:00" }
        let ours = item { $0.startDate = "2026-12-20"; $0.startTime = "15:00" }
        let theirs = item { $0.startDate = "2026-12-21"; $0.startTime = "09:00" }
        #expect(judge([was, ours], theirs).lost == [0])
        // A length is its own.
        var longer = was
        longer.duration = 30
        #expect(judge([was, longer], theirs) == WaitingVerdict())
    }

    @Test func useMineEndsWhereTheyLeftIt() {
        let states = [item(), item { $0.startTime = "19:00"; $0.duration = 60 },
                      item { $0.startTime = "19:00"; $0.duration = 15 }]
        #expect(judge(states, item { $0.startTime = "11:00" }) == WaitingVerdict(dropped: [0], lost: [0], again: [0, 1]))
    }

    @Test func aResumeEndsThePauseOnTheServersDay() {
        let states = [habit { $0.pausedAt = "2026-12-01T10:00:00Z" },
                      habit { $0.pausedAt = "2026-12-01T10:00:00Z"; $0.pausedUntil = "2026-12-19" }]
        #expect(judge(states, habit { $0.pausedAt = "2026-12-01T10:00:00Z"; $0.pausedUntil = "2026-12-20" })
                == WaitingVerdict())
    }

    @Test func aRenamedProjectRefiledNothing() {
        let filed = { (name: String, id: String) in self.item { $0.project = name; $0.projectId = id } }
        let ours = [filed("Work", "p1"), filed("Home", "p2")]
        #expect(judge(ours, filed("Job", "p1")) == WaitingVerdict())
        #expect(judge(ours, filed("Gym", "p3")).lost == [0])
    }

    @Test func daysMerge() {
        let done = habit { $0.completedDates = [self.day] }, skipped = habit { $0.skippedDates = [self.day] }
        // Another day of theirs is no clash.
        #expect(judge([habit(), done], habit { $0.completedDates = ["2026-12-19"] }) == WaitingVerdict())
        // Done beats skipped, whichever side it is on, and nothing is said.
        #expect(judge([habit(), done], skipped) == WaitingVerdict(unskip: [0: day], counts: [0: 0]))
        // Already there, by a tick the route would refuse on the way.
        #expect(judge([habit(), done, skipped], skipped) == WaitingVerdict(dropped: [0, 1]))
        #expect(judge([habit(), skipped], done) == WaitingVerdict(dropped: [0]))
        #expect(judge([habit(), skipped], done, before: 60).dropped.isEmpty)
        // A tick undone here again doesn't take theirs off.
        #expect(judge([habit(), skipped, habit()], done, before: 60) == WaitingVerdict(dropped: [0, 1]))
        // A habit's status is only what the last tick left.
        let ticked = habit { $0.completedDates = [self.day]; $0.status = "done" }
        #expect(judge([habit(), ticked], habit { $0.status = "skipped"; $0.skippedDates = ["2026-12-19"] })
                == WaitingVerdict())
    }

    @Test func countsTakeTheHigher() {
        let at = { (n: Int) in self.habit { $0.dailyCounts = [self.day: n]; $0.timesPerDay = 4 } }
        #expect(judge([at(1), at(2)], at(3)) == WaitingVerdict(dropped: [0]))
        #expect(judge([at(0), at(1), at(3)], at(2)).counts == [1: 3])
        #expect(judge([at(3), at(2)], at(4), before: 60).counts == [0: 2])
        // Theirs finished the day; ours was still counting.
        let finished = habit { $0.dailyCounts = [self.day: 4]; $0.completedDates = [self.day]; $0.timesPerDay = 4 }
        #expect(judge([at(1), at(2)], finished) == WaitingVerdict(dropped: [0]))
        #expect(judge([at(1), finished], at(2)).counts == [0: 4])
    }

    @Test func notesKeepBoth() {
        let says = { (notes: String?) in self.item { $0.notes = notes } }
        let long = judgeWaiting([says("a"), says("a\nmine")], at: [made], theirs: says("a\ntheirs"), today: day,
                                notesLimit: 8)
        #expect(long.lost == [0] && long.notes.isEmpty)
        #expect(judge([says("milk"), says("milk\neg"), says("milk\neggs")], says("milk\nbread"))
                == WaitingVerdict(dropped: [0], notes: [1: "milk\nbread\neggs"]))
    }

    @Test(arguments: [
        ["milk", "milk\neggs", "milk\nbread", "milk\nbread\neggs"],
        ["", "mine", "theirs", "theirs\nmine"],
        ["a\nb\nc", "A\nb\nc", "a\nb\nC", "A\nb\nC"],
        ["a", "a b", "a c", "a c\n\na b"],
        ["a", "", "a b", "a b"],
        ["a", "a b", "", "a b"],
        ["a\nb", "a", "a\nb\nc", "a\nc"],
        ["a\nb", "a\nb\nc", "a", "a\nc"],
        ["a", "", "a\nb", "b"],
        ["a", "a\nb", "a\nb\nc", "a\nb\nc"],
    ])
    func notesMergeAsTheWebs(_ c: [String]) {
        #expect(mergeNotes(c[0], c[1], c[2]) == c[3])
    }

    @Test func theWords() {
        #expect(NotKeptCopy.line(.move, title: "Call mom", gone: false)
                == "Your move of \u{201C}Call mom\u{201D} wasn\u{2019}t kept: it changed on another device")
        #expect(NotKeptCopy.line(.change, title: "Call mom", gone: true)
                == "Your change to \u{201C}Call mom\u{201D} wasn\u{2019}t kept: it was deleted on another device")
        #expect(NotKeptCopy.line(count: 3, allGone: false)
                == "3 changes weren\u{2019}t kept: another device got to them first")
    }
}
