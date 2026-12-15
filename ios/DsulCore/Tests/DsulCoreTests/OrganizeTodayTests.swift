import Foundation
import Testing
@testable import DsulCore

/// OrganizeToday.swift (lib/organize-today.ts): the phone's Organize page,
/// "G2 Today first". Moving today is what is on TODAY's day list, the list
/// Today draws; everything else is the rest, with its second line and trail.
@Suite struct OrganizeTodayTests {
    private let zone = "America/New_York"
    /// A Monday.
    private let today = DayString("2026-12-14")!

    private func id(_ n: Int) -> UUID {
        UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", n))!
    }

    private func habit(_ n: Int, _ title: String, time: String? = nil, duration: Int? = nil,
                       done: Bool = false, skipped: Bool = false, frequency: String = "daily",
                       project: String? = nil) -> Item {
        Item(id: id(n), type: "habit", title: title, status: "pending", startDate: "2026-12-01", startTime: time,
             timeBucket: "anytime", repeatFrequency: frequency, project: project, duration: duration, order: n,
             streak: 0, completedDates: done ? [today.description] : [],
             skippedDates: skipped ? [today.description] : [])
    }

    private func task(_ n: Int, _ title: String, on day: String = "2026-12-14", time: String? = nil,
                      status: String = "pending", project: String? = nil, parent: String? = nil) -> Item {
        Item(id: id(n), type: "task", title: title, status: status, startDate: day, startTime: time,
             timeBucket: "anytime", project: project, parentItemId: parent, order: n)
    }

    private func page(items: [Item], routines: [Routine] = [], seasons: [Season] = [], goals: [Goal]? = nil,
                      projects: [Project] = [], organizeOn: Bool = true, on day: DayString? = nil) -> OrganizeTodayList {
        let date = day ?? today
        let list = organizeDayList(items: items, projects: projects, routines: routines, seasons: seasons,
                                   date: date, timeZone: zone, showCompletedTasks: true)
        return organizeToday(OrganizeTodayInput(today: date, timeZone: zone, items: items, day: list,
                                                routines: routines, seasons: seasons, goals: goals,
                                                projects: projects, organizeOn: organizeOn))
    }

    private func row(_ list: OrganizeTodayList, _ name: String) -> OrganizeTodayRow? {
        (list.moving + list.rest).first { $0.name == name }
    }

    // MARK: Routines

    @Test func aRoutineWithHabitsDueMovesWithItsNextAndCount() throws {
        let items = [habit(1, "Tones", done: true), habit(2, "Pimsleur", duration: 30), habit(3, "Flashcards")]
        let chinese = Routine(id: "r", name: "Learn Chinese", itemIds: [id(1), id(2), id(3)])
        let r = try #require(row(page(items: items, routines: [chinese]), "Learn Chinese"))
        #expect(r.group == .moving)
        #expect(r.sub == "Next: Pimsleur \u{00B7} 30 min")
        #expect(r.trail == "1 of 3")
        #expect(r.trailSpoken == "1 of 3 done")
    }

    @Test func aRoutineAllDoneGoesToEverythingElse() throws {
        let items = [habit(1, "Tones", done: true), habit(2, "Pimsleur", done: true)]
        let chinese = Routine(id: "r", name: "Learn Chinese", itemIds: [id(1), id(2)])
        let r = try #require(row(page(items: items, routines: [chinese]), "Learn Chinese"))
        #expect(r.group == .rest)
        #expect(r.sub == "Done today")
        #expect(r.trail == nil)
    }

    @Test func aSkippedMemberCountsOnNeitherSide() throws {
        let items = [habit(1, "Tones", done: true), habit(2, "Pimsleur", skipped: true)]
        let chinese = Routine(id: "r", name: "Learn Chinese", itemIds: [id(1), id(2)])
        #expect(row(page(items: items, routines: [chinese]), "Learn Chinese")?.sub == "Done today")
    }

    @Test func aRoutineNotDueTodaySaysItsTimeAndSize() throws {
        // Weekends only: nothing on a Monday.
        let items = [habit(1, "Long run", frequency: "weekends"), habit(2, "Stretch", frequency: "weekends")]
        let weekend = Routine(id: "r", name: "Weekend", usualTime: "07:00", itemIds: [id(1), id(2)])
        let r = try #require(row(page(items: items, routines: [weekend]), "Weekend"))
        #expect(r.group == .rest)
        #expect(r.sub == "7:00 am \u{00B7} 2 habits")
        let bare = Routine(id: "b", name: "Bare")
        #expect(row(page(items: [], routines: [bare]), "Bare")?.sub == "Nothing in it yet")
        let mixed = Routine(id: "m", name: "Mixed", itemIds: [id(1), id(9)])
        let withTask = items + [task(9, "Pack", on: "2026-12-20")]
        #expect(row(page(items: withTask, routines: [mixed]), "Mixed")?.sub == "2 items")
    }

    @Test func aPausedOrHeldRoutineIsNotListed() {
        let items = [habit(1, "Tones")]
        let paused = Routine(id: "p", name: "Paused", pausedAt: "2026-12-01T12:00:00Z", itemIds: [id(1)])
        let held = Routine(id: "h", name: "Held", itemIds: [id(1)])
        let off = Season(id: "s", name: "Off", state: "paused", routineIds: ["h"])
        let list = page(items: items, routines: [paused, held], seasons: [off])
        #expect(row(list, "Paused") == nil)
        #expect(row(list, "Held") == nil)
        #expect(row(list, "Off") == nil)
    }

    // MARK: Projects

    @Test func aProjectWithOpenItemsTodayMoves() throws {
        let items = [task(1, "Wrap the presents", time: "14:00", project: "Christmas"),
                     task(2, "Write cards", project: "christmas"),
                     task(3, "Buy tree", on: "2026-12-20", project: "Christmas")]
        let xmas = Project(id: "p", name: "Christmas")
        let r = try #require(row(page(items: items, projects: [xmas]), "Christmas"))
        #expect(r.group == .moving)
        #expect(r.sub == "Wrap the presents \u{00B7} 2:00 pm")
        #expect(r.trail == "2 today")
        #expect(r.minute == 14 * 60)
    }

    @Test func aProjectWithOneOpenItemHasNoTrail() throws {
        let items = [task(1, "Write cards", project: "Christmas"),
                     task(2, "Post cards", status: "completed", project: "Christmas")]
        let r = try #require(row(page(items: items, projects: [Project(id: "p", name: "Christmas")]), "Christmas"))
        #expect(r.sub == "Write cards")
        #expect(r.trail == nil)
    }

    @Test func aProjectBlockTodayMoves() throws {
        let writing = Project(id: "w", name: "Writing", repeatFrequency: "weekdays", timeBucket: "morning",
                              startTime: "06:30", duration: 60)
        let r = try #require(row(page(items: [], projects: [writing]), "Writing"))
        #expect(r.group == .moving)
        #expect(r.sub == "Block 6:30am\u{2013}7:30am")
        #expect(r.minute == 390)
    }

    @Test func aProjectAtRestCountsWhatIsOpen() throws {
        let items = [task(1, "Book dentist", on: "2026-12-20", project: "Health"),
                     task(2, "Gym bag", on: "2026-12-21", project: "Health"),
                     task(3, "Done", on: "2026-12-01", status: "completed", project: "Health"),
                     task(4, "Sub", on: "2026-12-20", project: "Health", parent: "x")]
        let health = Project(id: "h", name: "Health")
        let r = try #require(row(page(items: items, projects: [health]), "Health"))
        #expect(r.group == .rest)
        #expect(r.sub == "2 open")
        #expect(row(page(items: [], projects: [Project(id: "e", name: "Empty")]), "Empty")?.sub == "Nothing open")
    }

    // MARK: Goals

    @Test func aGoalWithAMilestoneTodayMoves() throws {
        let items = [task(1, "Tempo run"), task(2, "10K", on: "2026-12-25"),
                     task(3, "5K", on: "2026-11-01", status: "completed")]
        let goal = Goal(id: "g", name: "Run a half marathon", targetOn: "2027-04-14",
                        milestoneIds: [id(2), id(3)], checkinIds: [id(1)])
        let r = try #require(row(page(items: items, goals: [goal]), "Run a half marathon"))
        #expect(r.group == .moving)
        #expect(r.sub == "Tempo run")
        let timed = items.map { $0.id == id(1) ? Item(id: id(1), type: "task", title: "Tempo run", status: "pending",
                                                         startDate: "2026-12-14", startTime: "18:00",
                                                         timeBucket: "evening") : $0 }
        #expect(row(page(items: timed, goals: [goal]), "Run a half marathon")?.sub == "Tempo run \u{00B7} 6:00 pm")
        #expect(r.trail == "1 of 2")
        #expect(r.trailSpoken == "1 of 2 milestones reached")
    }

    @Test func aGoalAtRestSaysItsTargetAndNext() throws {
        let items = [task(2, "10K", on: "2026-12-25")]
        let goal = Goal(id: "g", name: "Run", targetOn: "2027-04-14", milestoneIds: [id(2)])
        let r = try #require(row(page(items: items, goals: [goal]), "Run"))
        #expect(r.group == .rest)
        #expect(r.sub == "Apr 14 \u{00B7} next: 10K on Dec 25")
        #expect(r.trail == "0 of 1")
        #expect(row(page(items: [], goals: [Goal(id: "b", name: "Bare")]), "Bare")?.sub == nil)
        #expect(row(page(items: items, goals: [Goal(id: "u", name: "Undated", milestoneIds: [id(2)])]), "Undated")?.sub
            == "Next: 10K on Dec 25")
        // An ended goal is not listed.
        #expect(row(page(items: [], goals: [Goal(id: "a", name: "Won", state: "achieved")]), "Won") == nil)
    }

    @Test func goalsOffListsNoGoal() {
        let list = page(items: [], goals: nil)
        #expect(list.isEmpty)
    }

    // MARK: Seasons

    @Test func seasonsNeverMoveAndOffOnesAreNotListed() throws {
        let winter = Season(id: "w", name: "Winter", startsOn: "2026-12-01", endsOn: "2027-03-20")
        let spring = Season(id: "s", name: "Spring", startsOn: "2027-03-21")
        let always = Season(id: "a", name: "Always", state: "active")
        let ended = Season(id: "e", name: "Autumn", startsOn: "2026-09-01", endsOn: "2026-11-30")
        let paused = Season(id: "p", name: "Paused", state: "paused")
        let list = page(items: [], seasons: [winter, spring, always, ended, paused])
        #expect(list.moving.isEmpty)
        #expect(row(list, "Winter")?.sub == "On until Mar 20")
        #expect(row(list, "Spring")?.sub == "Starts Mar 21")
        #expect(row(list, "Always")?.sub == "On")
        #expect(row(list, "Autumn") == nil)
        #expect(row(list, "Paused") == nil)
    }

    // MARK: Order, track, switches

    @Test func movingSortsByTimeThenNameAndRestByKindThenName() {
        let items = [habit(1, "Tones"), task(2, "Late", time: "18:00", project: "Zeta"),
                     task(3, "Early", time: "08:00", project: "Beta"), task(4, "Whenever", project: "Alpha")]
        let evening = Routine(id: "r", name: "Evening", usualTime: "20:00", itemIds: [id(1)])
        let projects = [Project(id: "z", name: "Zeta"), Project(id: "b", name: "Beta"),
                        Project(id: "a", name: "Alpha"), Project(id: "c", name: "calm")]
        let season = Season(id: "s", name: "Winter", state: "active")
        let goal = Goal(id: "g", name: "Goal")
        let list = page(items: items, routines: [evening], seasons: [season], goals: [goal], projects: projects)
        #expect(list.moving.map(\.name) == ["Beta", "Zeta", "Evening", "Alpha"])
        #expect(list.rest.map(\.name) == ["Goal", "calm", "Winter"])
        #expect(list.kinds == [.routine, .goal, .project, .season])
        #expect(list.filtered(.project).moving.map(\.name) == ["Beta", "Zeta", "Alpha"])
        #expect(list.filtered(.project).rest.map(\.name) == ["calm"])
        #expect(list.filtered(nil) == list)
    }

    @Test func theTrackOffersOnlyKindsOnThePage() {
        let list = page(items: [], projects: [Project(id: "p", name: "Home")])
        #expect(list.kinds == [.project])
    }

    @Test func organizeOffListsOnlyGoals() {
        let list = page(items: [], routines: [Routine(id: "r", name: "R")], seasons: [Season(id: "s", name: "S")],
                        goals: [Goal(id: "g", name: "G")], projects: [Project(id: "p", name: "P")], organizeOn: false)
        #expect((list.moving + list.rest).map(\.kind) == [.goal])
    }

    @Test func movingIsTodayNotAnotherDay() {
        let items = [task(1, "Wrap", on: "2026-12-15", project: "Christmas")]
        let list = page(items: items, projects: [Project(id: "p", name: "Christmas")])
        #expect(row(list, "Christmas")?.group == .rest)
    }

    @Test func groupHeads() {
        #expect(OrganizeTodayGroup.moving.title == "Moving today")
        #expect(OrganizeTodayGroup.rest.title == "Everything else")
    }
}
