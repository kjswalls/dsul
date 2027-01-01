import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Mobile overhaul phase 3: what a Today row's sorting swipe and peek offer,
/// what each move writes, the routine fold's peek, and the braindump drawer's
/// drop onto the day (Model/RowMovesModel.swift).
@MainActor
@Suite struct RowMovesTests {
    /// A Thursday, as SamplePlannerTests and ItemSheetTests use.
    private func makePlanner() -> SamplePlanner {
        SamplePlanner(todayString: "2026-10-01", now: { PlannerJSON.noon })
    }

    private func named(_ planner: SamplePlanner, _ title: String) throws -> SampleItem {
        try #require(planner.items.first { $0.title == title })
    }

    /// Journal as a habit for Thursdays alone, today's turn open.
    private func weekly(_ planner: SamplePlanner) throws -> SampleItem {
        let i = try #require(planner.items.firstIndex { $0.title == "Journal" })
        planner.items[i].repeatFrequency = "custom"
        planner.items[i].repeatDays = [4]
        return planner.items[i]
    }

    // MARK: One turn of a habit

    /// The swipe stays Skip, pulled further it picks a day, and the peek and the
    /// page's foot hold Tomorrow too; each moves just this one, with its Undo.
    @Test func aWeeklyHabitMovesJustThisOne() throws {
        let planner = makePlanner()
        let journal = try weekly(planner)
        #expect(planner.swipeMoves(for: journal, on: planner.today) == SwipeMoves(right: nil, left: .skip, farLeft: .pickDay))
        #expect(planner.peekMoves(for: journal, on: planner.today) == [.nextDay, .skip, .pickDay, .delete])
        #expect(planner.footKeyModels(for: journal, on: planner.today).filter(\.enabled).map(\.id)
            == [FootKeys.tomorrow, FootKeys.pickDay, FootKeys.skip])

        planner.runMove(.nextDay, on: journal.id, day: planner.today, undoable: true)
        #expect(planner.item(journal.id)?.movedDates == ["2026-10-01": "2026-10-02"])
        let toast = try #require(planner.moveUndo)
        #expect(toast.line == "Moved to Tomorrow")

        // The day it left says where it went, and the key puts it back.
        let chip = try #require(planner.dayShelf(skipped: [], on: planner.today).moved.first)
        #expect(chip.title == "Journal")
        #expect(chip.went == "Fri")
        #expect(chip.canAct)
        let landed = try #require(planner.item(journal.id))
        #expect(planner.cameFrom(landed, on: planner.today.adding(days: 1)) == "Thu")
        #expect(planner.cameFrom(landed, on: planner.today.adding(days: 7)) == nil)
        planner.undoMove(toast)
        #expect(planner.item(journal.id) == journal)

        planner.moveToTomorrow(journal.id, day: planner.today)
        planner.actOnShelfChip(chip, on: planner.today)
        #expect(planner.item(journal.id) == journal)
        #expect(planner.dayShelf(skipped: [], on: planner.today).moved.isEmpty)

        planner.moveToTomorrow(journal.id, day: planner.today)
        planner.display.showSkipped = false
        #expect(planner.dayShelf(skipped: [], on: planner.today).moved.isEmpty)
    }

    /// Pick a day refuses the days the habit has already, in words.
    @Test func thePickerSaysWhyADayIsTaken() throws {
        let planner = makePlanner()
        let journal = try weekly(planner)
        let today = planner.today
        #expect(planner.turnRefusal(journal.id, to: today.adding(days: 7), on: today) == "Already has Journal")
        #expect(planner.turnRefusal(journal.id, to: today, on: today) == "Already on Thu, Oct 1")
        #expect(planner.turnRefusal(journal.id, to: today.adding(days: 2), on: today) == nil)
        #expect(planner.firstFreeDay(journal.id, from: today.adding(days: 7), on: today) == today.adding(days: 8))
        planner.pickDay(journal.id, to: today.adding(days: 7), from: today)
        #expect(planner.item(journal.id) == journal)
        planner.pickDay(journal.id, to: today.adding(days: 2), from: today)
        #expect(planner.item(journal.id)?.movedDates == ["2026-10-01": "2026-10-03"])

        // A one-off keeps its own rules.
        let roadmap = try named(planner, "Draft Q4 roadmap")
        #expect(planner.turnNote(roadmap.id) == nil)
        #expect(planner.turnRefusal(roadmap.id, to: today.adding(days: -3), on: today) == nil)
    }

    // MARK: The swipe

    @Test func aOneOffSwipesRightToBraindumpAndLeftToTomorrowThenPickADay() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        let moves = planner.swipeMoves(for: roadmap, on: planner.today)
        #expect(moves == SwipeMoves(right: .braindump, left: .nextDay, farLeft: .pickDay))
        #expect(planner.swipeWord(.braindump, for: roadmap, on: planner.today) == "Braindump")
        #expect(planner.swipeWord(.nextDay, for: roadmap, on: planner.today) == "Tomorrow")
        #expect(planner.swipeWord(.pickDay, for: roadmap, on: planner.today) == "Pick a day")
    }

    /// A Braindump row (Kirby, 2026-12-30): right is Today, and the peek
    /// leads with it; the swipe's Undo puts it back in Braindump.
    @Test func aBraindumpRowSwipesRightToTodayAndUndoPutsItBack() throws {
        let planner = makePlanner()
        let row = try #require(planner.braindump.first { !$0.recurs && !planner.isDone($0) })
        #expect(planner.swipeMoves(for: row, on: planner.today)
            == SwipeMoves(right: .today, left: .nextDay, farLeft: .pickDay))
        #expect(planner.peekMoves(for: row, on: planner.today) == [.today, .nextDay, .pickDay, .delete])
        #expect(planner.swipeWord(.today, for: row, on: planner.today) == "Today")
        #expect(planner.swipeWord(.nextDay, for: row, on: planner.today) == "Tomorrow")
        planner.runMove(.nextDay, on: row.id, day: planner.today, undoable: true)
        #expect(planner.item(row.id)?.startDate == "2026-10-02")
        planner.undoMove(try #require(planner.moveUndo))
        #expect(planner.braindump.contains { $0.id == row.id })
        planner.runMove(.today, on: row.id, day: planner.today, undoable: true)
        #expect(planner.item(row.id)?.startDate == "2026-10-01")
        #expect(!planner.braindump.contains { $0.id == row.id })
        let toast = try #require(planner.moveUndo)
        #expect(toast.line == "Moved to Today")
        planner.undoMove(toast)
        #expect(planner.braindump.contains { $0.id == row.id })
        #expect((planner.item(row.id)?.startDate ?? "").isEmpty)
    }

    /// A habit comes back on its own: no Braindump, and left is Skip today.
    @Test func aHabitSwipesLeftToSkipTodayAndNotRight() throws {
        let planner = makePlanner()
        // Journal is still open today in the sample.
        let journal = try named(planner, "Journal")
        let moves = planner.swipeMoves(for: journal, on: planner.today)
        #expect(moves.right == nil)
        #expect(moves.farLeft == nil)
        #expect(moves.left == .skip)
        #expect(planner.swipeWord(.skip, for: journal, on: planner.today) == "Skip today")
    }

    @Test func theCommitPointAndThePullFurther() {
        let moves = SwipeMoves(right: .braindump, left: .nextDay, farLeft: .pickDay)
        #expect(moves.committed(at: 40) == nil)
        #expect(moves.committed(at: SwipeMoves.commit) == .braindump)
        #expect(moves.committed(at: -40) == nil)
        #expect(moves.committed(at: -SwipeMoves.commit) == .nextDay)
        #expect(moves.committed(at: -SwipeMoves.far) == .pickDay)
        #expect(moves.showing(at: -10) == .nextDay)
        #expect(moves.showing(at: -SwipeMoves.far - 1) == .pickDay)
        #expect(moves.showing(at: 10) == .braindump)

        // A side with nothing doesn't move; past the last point it resists.
        let leftOnly = SwipeMoves(right: nil, left: .skip, farLeft: nil)
        #expect(leftOnly.follow(50) == 0)
        #expect(leftOnly.committed(at: -300) == .skip)
        #expect(leftOnly.follow(-300) > -300)
        #expect(leftOnly.follow(-300) < -SwipeMoves.commit)
        #expect(SwipeMoves.none.follow(-120) == 0)
    }

    @Test func swipingRightSendsTheRowBackToTheBraindump() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.braindump, on: roadmap.id, day: planner.today)
        #expect(planner.braindump.contains { $0.id == roadmap.id })
        #expect(planner.item(roadmap.id)?.startDate == nil)
    }

    @Test func swipingLeftCarriesTheRowToTomorrow() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.nextDay, on: roadmap.id, day: planner.today)
        #expect(planner.item(roadmap.id)?.startDate == "2026-10-02")
        #expect(!planner.dayItems.contains { $0.id == roadmap.id })
    }

    @Test func pullingFurtherOpensTheDayPicker() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.pickDay, on: roadmap.id, day: planner.today)
        #expect(planner.activeSheet == .pickDay(roadmap.id, from: DayString("2026-10-02")!))
        #expect(planner.item(roadmap.id)?.startDate == "2026-10-01")
    }

    // MARK: Undo (mobile overhaul R2-1)

    @Test func aSwipeToBraindumpOffersUndoAndUndoPutsTheRowBack() throws {
        let planner = makePlanner()
        let before = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.braindump, on: before.id, day: planner.today, undoable: true)
        let toast = try #require(planner.moveUndo)
        #expect(toast.line == "Back in Braindump")
        planner.undoMove(toast)
        #expect(planner.moveUndo == nil)
        let back = try #require(planner.item(before.id))
        #expect(back.startDate == before.startDate)
        #expect(back.startTime == before.startTime)
        #expect(planner.dayItems.contains { $0.id == before.id })
    }

    @Test func aSwipeToTomorrowOffersUndoAndUndoMovesItBack() throws {
        let planner = makePlanner()
        let before = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.nextDay, on: before.id, day: planner.today, undoable: true)
        let toast = try #require(planner.moveUndo)
        #expect(toast.line == "Moved to Tomorrow")
        planner.undoMove(toast)
        #expect(planner.item(before.id)?.startDate == "2026-10-01")
    }

    @Test func aSkipOffersUndoAndUndoUnskips() throws {
        let planner = makePlanner()
        let journal = try named(planner, "Journal")
        planner.runMove(.skip, on: journal.id, day: planner.today, undoable: true)
        #expect(planner.isSkipped(try named(planner, "Journal"), on: planner.today))
        let toast = try #require(planner.moveUndo)
        #expect(toast.line == "Skipped today")
        planner.undoMove(toast)
        #expect(!planner.isSkipped(try named(planner, "Journal"), on: planner.today))
    }

    @Test func aNewMoveReplacesTheToastAndAPeekOffersNone() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        let journal = try named(planner, "Journal")
        planner.runMove(.nextDay, on: roadmap.id, day: planner.today, undoable: true)
        let first = try #require(planner.moveUndo)
        planner.runMove(.skip, on: journal.id, day: planner.today, undoable: true)
        let second = try #require(planner.moveUndo)
        #expect(second.id != first.id)
        #expect(second.itemId == journal.id)
        // A stale toast's timer leaves the newer one up.
        planner.dismissMoveUndo(first.id)
        #expect(planner.moveUndo?.id == second.id)

        let fresh = makePlanner()
        let other = try named(fresh, "Draft Q4 roadmap")
        fresh.runMove(.nextDay, on: other.id, day: fresh.today)
        #expect(fresh.moveUndo == nil)
    }

    @Test func aPickedDayFromASwipeOffersUndo() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.pickDay, on: roadmap.id, day: planner.today, undoable: true)
        planner.pickDay(roadmap.id, to: DayString("2026-10-06")!)
        let toast = try #require(planner.moveUndo)
        #expect(toast.line.hasPrefix("Moved to "))
        #expect(toast.line != "Moved to Tomorrow")
        planner.undoMove(toast)
        #expect(planner.item(roadmap.id)?.startDate == "2026-10-01")
    }

    // MARK: The peek

    @Test func aOneOffsPeekListsTheMovesInTheSpecsOrder() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        #expect(planner.peekMoves(for: roadmap, on: planner.today) == [.nextDay, .braindump, .pickDay, .delete])
        #expect(planner.peekLabel(.braindump, for: roadmap, on: planner.today) == "Back to Braindump")
    }

    @Test func aHabitsPeekSkipsInsteadOfCarrying() throws {
        let planner = makePlanner()
        let journal = try named(planner, "Journal")
        #expect(planner.peekMoves(for: journal, on: planner.today) == [.skip, .delete])
    }

    @Test func deleteAsksFirstAndTheConfirmDeletes() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        planner.runMove(.delete, on: roadmap.id, day: planner.today)
        let ask = try #require(planner.deleteAsk)
        #expect(ask.title == "Delete task?")
        #expect(planner.item(roadmap.id) != nil)
        planner.confirmDelete(ask)
        #expect(planner.deleteAsk == nil)
        #expect(planner.item(roadmap.id) == nil)
    }

    // MARK: A routine fold's peek

    @Test func aRoutinesPeekTicksTheNextHabitAndOpensItsPage() throws {
        let planner = makePlanner()
        let today = planner.today
        let section = try #require(planner.listSections(.all, on: today).first { $0.kind == .routine })
        let peek = try #require(planner.routinePeek(section, on: today))
        #expect(section.id == "routine:" + peek.routineId)
        // Meds and Stretch are done today; Journal is next.
        let next = try #require(peek.next)
        #expect(next.title == "Journal")
        #expect(peek.skippable == [next.id])
        #expect(peek.canPause)

        planner.toggleRow(next.id, on: today)
        let after = try #require(planner.listSections(.all, on: today).first { $0.id == section.id })
        #expect(planner.routinePeek(after, on: today)?.next == nil)

        planner.openRoutine(peek.routineId)
        #expect(planner.organizeRequest == .container(.routine, id: peek.routineId))
    }

    @Test func aProjectSectionHasNoRoutinePeek() throws {
        let planner = makePlanner()
        let section = try #require(planner.listSections(.all).first { $0.kind != .routine })
        #expect(planner.routinePeek(section, on: planner.today) == nil)
    }

    // MARK: A habit set aside

    /// Paused with no return day, a habit waits in the braindump; dropped on
    /// a part of the day it resumes there (lib/braindump-habits.ts).
    @Test func aHabitSetAsideComesBackWhereItIsDropped() throws {
        let planner = makePlanner()
        let journal = try named(planner, "Journal")
        #expect(planner.parkedHabits.isEmpty)
        planner.pause(journal.id, until: nil)
        #expect(planner.parkedHabits.map(\.id) == [journal.id])
        #expect(!planner.braindump.contains { $0.id == journal.id })

        planner.placeOnDay(journal.id, bucket: .evening)
        #expect(planner.parkedHabits.isEmpty)
        #expect(planner.item(journal.id)?.timeBucket == "evening")

        // On an hour, it takes the hour; on List, the resume is the drop.
        planner.pause(journal.id, until: nil)
        planner.schedule(journal.id, startMin: 9 * 60)
        #expect(planner.item(journal.id)?.startTime == "09:00")
        #expect(planner.item(journal.id)?.timeBucket == "morning")
        planner.pause(journal.id, until: nil)
        planner.placeOnDay(journal.id, bucket: nil)
        #expect(planner.parkedHabits.isEmpty)
        #expect(planner.item(journal.id)?.startTime == "09:00")
    }

    /// One paused until a day comes back by itself, so it doesn't wait there.
    @Test func aHabitPausedUntilADayIsNotSetAside() throws {
        let planner = makePlanner()
        let journal = try named(planner, "Journal")
        planner.pause(journal.id, until: "2026-10-08")
        #expect(planner.parkedHabits.isEmpty)
        planner.placeOnDay(journal.id, bucket: .evening)
        #expect(planner.item(journal.id)?.pausedUntil == "2026-10-08")
    }

    // MARK: The drawer

    @Test func theKeyOpensAndClosesTheDrawer() {
        let planner = makePlanner()
        #expect(planner.drawer == .closed)
        planner.toggleDrawer()
        #expect(planner.drawer == .open)
        planner.drawer = .strip
        planner.toggleDrawer()
        #expect(planner.drawer == .closed)
    }

    @Test func aDrawerRowDroppedOnTheDayLandsThere() throws {
        let planner = makePlanner()
        let row = try #require(planner.braindump.first)
        planner.placeOnDay(row.id, bucket: nil)
        #expect(!planner.braindump.contains { $0.id == row.id })
        #expect(planner.item(row.id)?.startDate == "2026-10-01")
        #expect(planner.dayItems.contains { $0.id == row.id })
    }

    @Test func aDrawerRowDroppedOnACardLandsInThatPartOfTheDay() throws {
        let planner = makePlanner()
        let row = try #require(planner.braindump.first)
        planner.placeOnDay(row.id, bucket: .evening)
        #expect(planner.buckets()[.evening]?.contains { $0.id == row.id } == true)
    }

    @Test func aRowDroppedOnAnytimeLeavesThePartItHad() throws {
        let planner = makePlanner()
        let row = try #require(planner.braindump.first)
        planner.placeOnDay(row.id, bucket: .evening)
        planner.placeOnDay(row.id, bucket: .anytime)
        #expect(planner.buckets()[.anytime]?.contains { $0.id == row.id } == true)
        #expect(planner.buckets()[.evening]?.contains { $0.id == row.id } != true)
    }

    @Test func theDragStateRemembersTheDrawer() {
        let drag = ScheduleDrag()
        drag.begin(itemID: nil, durationMin: 30, drawer: .open)
        #expect(drag.drawerBeforeDrag == .open)
        drag.reset()
        #expect(drag.drawerBeforeDrag == nil)
    }
}
